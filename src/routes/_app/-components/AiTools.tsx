// Excalidraw's own AI tools, answered by this instance's server: "Text to
// diagram", and "Wireframe to code" for an AI frame. Excalidraw shows the page
// it makes in an iframe with no access to the app: `sandbox` without
// `allow-same-origin` gives it an origin of its own.

import {
  DiagramToCodePlugin,
  exportScene,
  getDataURL,
  getTextFromElements,
  parseSSEStream,
  type StreamChunk,
  TTDDialog,
  TTDDialogTrigger,
  type TTDPersistenceAdapter,
  TTDStreamFetch,
} from "@excalidraw/excalidraw"
import type {
  ExcalidrawImperativeAPI,
  GenerateDiagramToCode,
} from "@excalidraw/excalidraw/types"
import { type ComponentProps, useCallback, useState } from "react"
import { m } from "@/paraglide/messages"

/** Enough to read small labels; the model scales down anything larger. */
const MAX_PICTURE_SIDE = 2000
const MAX_PICTURE_SCALE = 2

type SubmitText =
  ComponentProps<typeof TTDDialog> extends infer Props
    ? Props extends { onTextSubmit: infer Submit }
      ? Submit
      : never
    : never

const submitText: SubmitText = ({
  messages,
  onChunk,
  onStreamCreated,
  signal,
}) =>
  TTDStreamFetch({
    url: "/api/ai/diagram",
    messages,
    onChunk,
    onStreamCreated,
    signal,
    extractRateLimits: true,
  })

/** The chats of an open drawing. They are gone with the tab, as are the prompts in them. */
function createChatStore(): TTDPersistenceAdapter {
  let chats: Awaited<ReturnType<TTDPersistenceAdapter["loadChats"]>> = []
  return {
    loadChats: async () => chats,
    saveChats: async (next) => {
      chats = next
    },
  }
}

async function pageFromWireframe(
  body: { image: string; text: string },
  onPartial?: (html: string) => void,
): Promise<string> {
  const response = await fetch("/api/ai/code", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!response.ok || !response.body)
    throw new Error((await response.text()) || m.ai_error_failed())
  let html = ""
  for await (const data of parseSSEStream(response.body.getReader())) {
    if (data === "[DONE]") break
    const chunk = JSON.parse(data) as StreamChunk
    if (chunk.type === "error") throw new Error(chunk.error.message)
    if (chunk.type !== "content") continue
    html += chunk.delta
    onPartial?.(html)
  }
  return html
}

export function AiTools({ api }: { api: ExcalidrawImperativeAPI }) {
  const [chatStore] = useState(createChatStore)
  const generate = useCallback<GenerateDiagramToCode>(
    async ({ frame, children, onPartial }) => {
      const picture = await exportScene({
        type: "jpeg",
        data: {
          elements: children,
          appState: api.getAppState(),
          files: api.getFiles(),
        },
        config: {
          exportingFrame: frame,
          theme: "light",
          padding: 0,
          scale: (width, height) =>
            Math.min(
              MAX_PICTURE_SCALE,
              MAX_PICTURE_SIDE / Math.max(width, height),
            ),
        },
      })
      return {
        html: await pageFromWireframe(
          {
            image: await getDataURL(picture),
            text: getTextFromElements(children),
          },
          onPartial,
        ),
      }
    },
    [api],
  )
  return (
    <>
      <TTDDialog onTextSubmit={submitText} persistenceAdapter={chatStore} />
      <TTDDialogTrigger />
      <DiagramToCodePlugin generate={generate} />
    </>
  )
}
