import {
  elementsOverlappingBBox,
  exportScene,
  getCommonBounds,
} from "@excalidraw/excalidraw"
import type {
  ExcalidrawFrameLikeElement,
  NonDeleted,
} from "@excalidraw/excalidraw/element/types"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"

export type SlideTheme = "light" | "dark"

/** What `exportScene` draws for one slide. Null when its frame is gone. */
function slideExport(
  api: ExcalidrawImperativeAPI,
  slideId: string,
  options: { theme: SlideTheme; width: number },
) {
  const elements = api.getSceneElements()
  const frame = elements.find(({ id }) => id === slideId) as
    | NonDeleted<ExcalidrawFrameLikeElement>
    | undefined
  if (!frame) return null
  return {
    frame,
    options: {
      data: {
        elements,
        appState: api.getAppState(),
        files: api.getFiles(),
      },
      config: {
        exportingFrame: frame,
        theme: options.theme,
        padding: 0,
        scale: (width: number) => options.width / width,
      },
    },
  }
}

/** A picture of the slide, `width` pixels wide, with the canvas background. */
export async function slideCanvas(
  api: ExcalidrawImperativeAPI,
  slideId: string,
  options: { theme: SlideTheme; width: number },
): Promise<HTMLCanvasElement | null> {
  const slide = slideExport(api, slideId, options)
  return slide && exportScene({ type: "canvas", ...slide.options })
}

export type SlidePicture = {
  jpeg: Blob
  /** The frame's size on the canvas. */
  width: number
  height: number
  notes: string
}

/** Wide enough to stay sharp on a 1440p projector. */
const EXPORT_WIDTH = 2560

/** The slide as a file holds it: always light, like paper. */
export async function slidePicture(
  api: ExcalidrawImperativeAPI,
  { id, notes }: { id: string; notes: string },
): Promise<SlidePicture | null> {
  const slide = slideExport(api, id, { theme: "light", width: EXPORT_WIDTH })
  if (!slide) return null
  const { width, height } = slide.frame
  const jpeg = await exportScene({ type: "jpeg", ...slide.options })
  return { jpeg, width, height, notes }
}

/**
 * Changes when the slide would look different: what lies on it, the images
 * that have arrived, the background. Cheap enough to ask after every edit.
 */
export function slideSignature(
  api: ExcalidrawImperativeAPI,
  slideId: string,
): string {
  const elements = api.getSceneElements()
  const frame = elements.find(({ id }) => id === slideId)
  if (!frame) return ""
  const files = api.getFiles()
  const [x1, y1, x2, y2] = getCommonBounds([frame])
  return [
    api.getAppState().viewBackgroundColor,
    ...elementsOverlappingBBox({
      elements,
      bounds: [x1, y1, x2, y2],
      type: "overlap",
    }).map((element) => {
      const loaded =
        element.type === "image" && element.fileId && element.fileId in files
      return `${element.id}:${element.version}:${element.versionNonce}${loaded ? "+" : ""}`
    }),
  ].join("|")
}
