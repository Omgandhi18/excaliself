// Every frame is a slide. Its place in the deck, whether it is skipped, and
// its speaker notes sit in the frame's `customData`, so they go wherever the
// drawing goes: saves, the Room, copies, `.excalidraw` files.

import { newElementWith } from "@excalidraw/excalidraw"
import type {
  ExcalidrawElement,
  ExcalidrawFrameLikeElement,
} from "@excalidraw/excalidraw/element/types"

/** Speaker notes ride in every full sync of the scene, so they stay short. */
export const MAX_NOTES_LENGTH = 5000

type SlideData = { order?: number; skipped?: boolean; notes?: string }

export type Slide = {
  id: string
  /** Null for a frame nobody named. */
  name: string | null
  skipped: boolean
  notes: string
}

const isFrame = (
  element: ExcalidrawElement,
): element is ExcalidrawFrameLikeElement =>
  element.type === "frame" || element.type === "magicframe"

/** Peers and imported files write this too, so nothing in it is trusted. */
function slideDataOf({ customData }: ExcalidrawElement): SlideData {
  const raw = customData?.slide
  if (typeof raw !== "object" || raw === null) return {}
  return {
    order: Number.isFinite(raw.order) ? raw.order : undefined,
    skipped: raw.skipped === true,
    notes: typeof raw.notes === "string" ? raw.notes : undefined,
  }
}

/** Row by row, left to right. A frame that starts above a row's middle is in it. */
function inReadingOrder(frames: ExcalidrawFrameLikeElement[]) {
  const rows: ExcalidrawFrameLikeElement[][] = []
  for (const frame of [...frames].sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1)
    if (row && frame.y < row[0].y + row[0].height / 2) row.push(frame)
    else rows.push([frame])
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x))
}

/**
 * The deck, in order. Frames nobody has moved in it yet come last, as they lie
 * on the canvas. The sort is stable, so two people reordering at once end up
 * with the same deck.
 */
export function readSlides(elements: readonly ExcalidrawElement[]): Slide[] {
  const frames = elements.filter(
    (element): element is ExcalidrawFrameLikeElement =>
      isFrame(element) && !element.isDeleted,
  )
  return inReadingOrder(frames)
    .map((frame) => ({ frame, data: slideDataOf(frame) }))
    .sort(
      (a, b) =>
        (a.data.order ?? Number.MAX_VALUE) - (b.data.order ?? Number.MAX_VALUE),
    )
    .map(({ frame, data }) => ({
      id: frame.id,
      name: frame.name?.trim() || null,
      skipped: data.skipped ?? false,
      notes: data.notes ?? "",
    }))
}

/** The scene with some frames' slide data changed; other elements are the same. */
export function withSlideData(
  elements: readonly ExcalidrawElement[],
  patches: ReadonlyMap<string, SlideData>,
): ExcalidrawElement[] {
  return elements.map((element) => {
    const patch = patches.get(element.id)
    if (!patch || !isFrame(element)) return element
    const current = slideDataOf(element)
    const slide = { ...current, ...patch }
    if (
      slide.order === current.order &&
      Boolean(slide.skipped) === Boolean(current.skipped) &&
      (slide.notes ?? "") === (current.notes ?? "")
    )
      return element
    return newElementWith(element, {
      customData: {
        ...element.customData,
        slide: {
          ...(slide.order !== undefined && { order: slide.order }),
          ...(slide.skipped && { skipped: true }),
          ...(slide.notes && { notes: slide.notes }),
        },
      },
    })
  })
}

/** Numbers every slide anew with the one at `from` moved to `to`. */
export function moveSlide(
  slides: readonly Slide[],
  from: number,
  to: number,
): Map<string, SlideData> {
  const ids = slides.map(({ id }) => id)
  ids.splice(to, 0, ...ids.splice(from, 1))
  return new Map(ids.map((id, order) => [id, { order }]))
}
