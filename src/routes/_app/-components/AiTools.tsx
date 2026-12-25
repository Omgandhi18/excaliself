// Excalidraw's own AI tools, answered by this instance's server: "Text to
// diagram", and "Wireframe to code" for an AI frame. Excalidraw shows the page
// it makes in an iframe with no access to the app: `sandbox` without
// `allow-same-origin` gives it an origin of its own.

import {
  DiagramToCodePlugin,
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
import { codeFromWireframe, wireframeOf } from "@/features/ai/wireframe"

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

export function AiTools({ api }: { api: ExcalidrawImperativeAPI }) {
  const [chatStore] = useState(createChatStore)
  const generate = useCallback<GenerateDiagramToCode>(
    async ({ frame, children, onPartial }) => ({
      html: await codeFromWireframe(
        await wireframeOf(api, children, frame),
        onPartial,
      ),
    }),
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
