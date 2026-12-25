import { syncMovedIndices } from "@excalidraw/element"
import { bumpVersion, newElementWith } from "@excalidraw/excalidraw"
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types"

/**
 * The canvas with a version on it, as one edit. Every element that changes
 * gets a revision above the canvas's own, so the Room and other tabs take it
 * for the newer one. What the version lacks is deleted, not dropped, for the
 * same reason.
 *
 * What was deleted before stays exactly as it is. Its place in the order
 * matters: Excalidraw repairs whatever is out of order as an edit, and the
 * Room would send that, text and all, to everyone.
 */
export function withVersion(
  current: readonly ExcalidrawElement[],
  version: readonly ExcalidrawElement[],
): ExcalidrawElement[] {
  const byId = new Map(current.map((element) => [element.id, element]))
  const brought = new Map<string, ExcalidrawElement>()
  const unchanged = new Set<string>()
  for (const element of version) {
    const now = byId.get(element.id)
    if (
      now &&
      !now.isDeleted &&
      now.version === element.version &&
      now.versionNonce === element.versionNonce
    )
      unchanged.add(element.id)
    else
      brought.set(
        element.id,
        bumpVersion(
          { ...element },
          Math.max(element.version, now?.version ?? 0),
        ),
      )
  }
  const staying = current
    .filter(({ id }) => !brought.has(id))
    .map((element) =>
      element.isDeleted || unchanged.has(element.id)
        ? element
        : newElementWith(element, { isDeleted: true }),
    )
  const all = [...staying, ...brought.values()].sort((a, b) =>
    placeOf(a) < placeOf(b) ? -1 : placeOf(a) > placeOf(b) ? 1 : 0,
  )
  // Two can want the same place. Only what is brought back gets a new one.
  return syncMovedIndices(all, brought as never)
}

const placeOf = ({ index }: ExcalidrawElement) => index ?? ""
