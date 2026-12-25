// An AI answer as the server-sent events Excalidraw's own client reads
// (`TTDStreamFetch` and `parseSSEStream`).

import type { StreamChunk } from "@excalidraw/excalidraw"

/** While the model thinks nothing else is sent, and proxies close quiet connections. */
const KEEP_ALIVE_MS = 15_000

/**
 * Drops lines that only open or close a code fence. Models are told not to
 * write them, and sometimes do. Passes on whole lines.
 */
export async function* withoutFences(
  chunks: AsyncIterable<string>,
): AsyncGenerator<string> {
  const isFence = (line: string) => /^\s*```\w*\s*$/.test(line)
  let rest = ""
  for await (const chunk of chunks) {
    const lines = (rest + chunk).split("\n")
    rest = lines.pop() ?? ""
    const kept = lines.filter((line) => !isFence(line))
    if (kept.length > 0) yield `${kept.join("\n")}\n`
  }
  if (rest && !isFence(rest)) yield rest
}

export function eventStream(options: {
  chunks: AsyncIterable<string>
  /** The message to show for an error. */
  describe: (error: unknown) => string
  /** The answer failed before any of it was sent. */
  onEmpty: () => Promise<void>
  /** The reader went away. */
  onCancel: () => void
}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  let keepAlive: ReturnType<typeof setInterval>
  return new ReadableStream({
    async start(controller) {
      let closed = false
      const write = (text: string) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(text))
        } catch {
          // Cancelled in between.
          closed = true
        }
      }
      const send = (chunk: StreamChunk) =>
        write(`data: ${JSON.stringify(chunk)}\n\n`)
      keepAlive = setInterval(() => write(": waiting\n\n"), KEEP_ALIVE_MS)
      let sent = false
      try {
        for await (const delta of options.chunks) {
          sent = true
          send({ type: "content", delta })
        }
        send({ type: "done", finishReason: "stop" })
      } catch (error) {
        send({ type: "error", error: { message: options.describe(error) } })
      }
      write("data: [DONE]\n\n")
      clearInterval(keepAlive)
      if (!sent) await options.onEmpty().catch(() => {})
      if (!closed) controller.close()
    },
    cancel() {
      clearInterval(keepAlive)
      options.onCancel()
    },
  })
}
