import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import { expect, test } from "vitest"
import type { SceneElement } from "@/features/collab/protocol"
import { reconcileElements } from "@/features/collab/reconcile"
import { withVersion } from "./apply"

const el = (id: string, version: number, extra: Record<string, unknown> = {}) =>
  ({
    id,
    type: "rectangle",
    version,
    versionNonce: version,
    index: "a0",
    isDeleted: false,
    ...extra,
  }) as unknown as ExcalidrawElement

const live = (elements: readonly { id: string; isDeleted?: boolean }[]) =>
  elements.filter((e) => !e.isDeleted).map((e) => e.id)

test("a restore wins in a Room that has moved on, for every kind of change", () => {
  const same = el("same", 2)
  const canvas = [
    same,
    el("moved", 9, { x: 500 }),
    el("removed", 6, { isDeleted: true }),
    el("added", 3),
  ]
  const version = [
    el("same", 2),
    el("moved", 4, { x: 10 }),
    el("removed", 5),
    el("purged", 7),
  ]
  const next = withVersion(canvas, version)

  // Untouched elements are not edits.
  expect(next[0]).toBe(same)

  // The Room holds what the canvas had, and takes the restored copies.
  const room = reconcileElements(
    canvas as unknown as SceneElement[],
    next as unknown as SceneElement[],
    {},
  )
  expect(live(room).sort()).toEqual(["moved", "purged", "removed", "same"])
  expect(room.find(({ id }) => id === "moved")?.x).toBe(10)
  // The version itself is not changed: it can be restored again.
  expect(version[1].version).toBe(4)
})
