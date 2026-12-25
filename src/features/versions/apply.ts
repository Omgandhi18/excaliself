import { bumpVersion, newElementWith } from "@excalidraw/excalidraw"
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types"

/**
 * The canvas with a version on it, as one edit. Every element that changes
 * gets a revision above the canvas's own, so the Room and other tabs take it
 * for the newer one. What the version lacks is deleted, not dropped, for the
 * same reason.
 */
export function withVersion(
  current: readonly ExcalidrawElement[],
  version: readonly ExcalidrawElement[],
): ExcalidrawElement[] {
  const byId = new Map(current.map((element) => [element.id, element]))
  const restored = new Set(version.map(({ id }) => id))
  return [
    ...version.map((element) => {
      const now = byId.get(element.id)
      if (
        now &&
        !now.isDeleted &&
        now.version === element.version &&
        now.versionNonce === element.versionNonce
      )
        return now
      return bumpVersion(
        { ...element },
        Math.max(element.version, now?.version ?? 0),
      )
    }),
    ...current
      .filter(({ id }) => !restored.has(id))
      .map((element) =>
        element.isDeleted
          ? element
          : newElementWith(element, { isDeleted: true }),
      ),
  ]
}
