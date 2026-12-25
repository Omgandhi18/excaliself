import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  getCommonBounds,
} from "@excalidraw/excalidraw"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import type { WorkshopNote } from "./protocol"

const NOTE_SIZE = 200
const NOTE_GAP = 24
const NOTES_IN_ROW = 6
const NOTE_COLOR = "#ffec99"

/**
 * Puts revealed notes on the facilitator's canvas as sticky notes, below
 * everything else, as an edit like any other: the Room shows it to the rest.
 * An element has its note's id, so a second reveal adds nothing twice.
 */
export function placeNotes(
  api: ExcalidrawImperativeAPI,
  notes: readonly WorkshopNote[],
) {
  const scene = api.getSceneElementsIncludingDeleted()
  const known = new Set(scene.map(({ id }) => id))
  const missing = notes.filter(({ id }) => !known.has(id))
  if (missing.length === 0) return
  const drawn = api.getSceneElements()
  const [left, , , bottom] =
    drawn.length > 0 ? getCommonBounds(drawn) : [0, 0, 0, 0]
  const placed = convertToExcalidrawElements(
    missing.map(({ id, text }, index) => ({
      type: "stickynote" as const,
      id,
      x: left + (index % NOTES_IN_ROW) * (NOTE_SIZE + NOTE_GAP),
      y:
        bottom +
        NOTE_GAP +
        Math.floor(index / NOTES_IN_ROW) * (NOTE_SIZE + NOTE_GAP),
      width: NOTE_SIZE,
      height: NOTE_SIZE,
      backgroundColor: NOTE_COLOR,
      label: { text },
    })),
    { regenerateIds: false },
  )
  api.updateScene({
    elements: [...scene, ...placed],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  })
  api.setViewport({ target: placed, fit: "scale-down" })
}
