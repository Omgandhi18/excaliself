// The browser's half of wireframe to code: the picture it sends, and the code
// as it streams back.

import {
  exportScene,
  getDataURL,
  getTextFromElements,
  parseSSEStream,
  type StreamChunk,
} from "@excalidraw/excalidraw"
import type {
  ExcalidrawFrameLikeElement,
  NonDeleted,
  NonDeletedExcalidrawElement,
} from "@excalidraw/excalidraw/element/types"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { m } from "@/paraglide/messages"
import type { MobileTarget } from "./mobile"

/** Enough to read small labels; the model scales down anything larger. */
const MAX_PICTURE_SIDE = 2000
const MAX_PICTURE_SCALE = 2

export type Wireframe = { image: string; text: string }

/** Elements as the model gets them. With a frame, cut to it. */
export async function wireframeOf(
  api: ExcalidrawImperativeAPI,
  elements: readonly NonDeletedExcalidrawElement[],
  frame: NonDeleted<ExcalidrawFrameLikeElement> | null,
): Promise<Wireframe> {
  const picture = await exportScene({
    type: "jpeg",
    data: {
      elements,
      appState: api.getAppState(),
      files: api.getFiles(),
    },
    config: {
      exportingFrame: frame,
      theme: "light",
      padding: 0,
      scale: (width, height) =>
        Math.min(MAX_PICTURE_SCALE, MAX_PICTURE_SIDE / Math.max(width, height)),
    },
  })
  return {
    image: await getDataURL(picture),
    text: getTextFromElements(elements),
  }
}

type Selectable = {
  id: string
  type: string
  frameId: string | null
  containerId?: string | null
}

/**
 * What a selection stands for: the picked elements, the labels in them, and
 * what is in a picked frame. With nothing picked, everything.
 */
export function selectedParts<T extends Selectable>(
  elements: readonly T[],
  selectedIds: Readonly<Record<string, boolean>>,
): { elements: T[]; frame: T | null } {
  const picked = elements.filter(({ id }) => selectedIds[id])
  if (picked.length === 0) return { elements: [...elements], frame: null }
  const isFrame = ({ type }: T) => type === "frame" || type === "magicframe"
  const inFrames = new Set(picked.filter(isFrame).map(({ id }) => id))
  const direct = new Set(
    elements
      .filter(
        ({ id, frameId }) =>
          selectedIds[id] || (frameId !== null && inFrames.has(frameId)),
      )
      .map(({ id }) => id),
  )
  return {
    elements: elements.filter(
      ({ id, containerId }) =>
        direct.has(id) || (containerId != null && direct.has(containerId)),
    ),
    // Only a frame on its own can be cut to.
    frame: picked.length === 1 && isFrame(picked[0]) ? picked[0] : null,
  }
}

/** Asks the server for code, a web page unless there is a target. */
export async function codeFromWireframe(
  body: Wireframe & { target?: MobileTarget },
  onPartial?: (code: string) => void,
): Promise<string> {
  const response = await fetch("/api/ai/code", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!response.ok || !response.body)
    throw new Error((await response.text()) || m.ai_error_failed())
  let code = ""
  for await (const data of parseSSEStream(response.body.getReader())) {
    if (data === "[DONE]") break
    const chunk = JSON.parse(data) as StreamChunk
    if (chunk.type === "error") throw new Error(chunk.error.message)
    if (chunk.type !== "content") continue
    code += chunk.delta
    onPartial?.(code)
  }
  return code
}
