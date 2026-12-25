// A stand-in for the Messages API in tests: records each request and streams
// back what the test asks for, in the real wire format, so the real SDK runs.

import { createServer, type IncomingMessage } from "node:http"
import type { AddressInfo } from "node:net"

export type FakeAnswer = {
  chunks?: string[]
  stopReason?: string
  /** Answers with this HTTP error instead. */
  status?: number
  /** Never finishes. */
  hang?: boolean
}

type Recorded = {
  headers: IncomingMessage["headers"]
  body: Record<string, unknown>
  aborted: boolean
}

export async function startFakeAnthropic(port = 0) {
  const requests: Recorded[] = []
  let answer: FakeAnswer = {}
  const server = createServer(async (request, response) => {
    let raw = ""
    for await (const chunk of request) raw += chunk
    const recorded: Recorded = {
      headers: request.headers,
      body: JSON.parse(raw),
      aborted: false,
    }
    requests.push(recorded)
    response.on("close", () => {
      recorded.aborted = !response.writableEnded
    })
    const { chunks = [], stopReason = "end_turn", status, hang } = answer
    if (status) {
      response.writeHead(status, {
        "content-type": "application/json",
        "x-should-retry": "false",
      })
      response.end(
        JSON.stringify({
          type: "error",
          error: { type: "api_error", message: "secret detail" },
        }),
      )
      return
    }
    response.writeHead(200, { "content-type": "text/event-stream" })
    const send = (type: string, data: object) =>
      response.write(
        `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`,
      )
    send("message_start", {
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: recorded.body.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    })
    send("content_block_start", {
      index: 0,
      content_block: { type: "text", text: "" },
    })
    for (const text of chunks)
      send("content_block_delta", {
        index: 0,
        delta: { type: "text_delta", text },
      })
    if (hang) return
    send("content_block_stop", { index: 0 })
    send("message_delta", {
      delta: { stop_reason: stopReason, stop_sequence: null },
      usage: { output_tokens: 2 },
    })
    send("message_stop", {})
    response.end()
  })
  await new Promise<void>((resolve) => server.listen(port, resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    answerWith: (next: FakeAnswer) => {
      answer = next
    },
    stop: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}
