import { syncInvalidIndices } from "@excalidraw/element"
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
    isDeleted: false,
    ...extra,
  }) as unknown as ExcalidrawElement

const live = (elements: readonly { id: string; isDeleted?: boolean }[]) =>
  elements.filter((e) => !e.isDeleted).map((e) => e.id)

test("a restore wins in a Room that has moved on, for every kind of change", () => {
  const same = el("same", 2, { index: "a0" })
  const canvas = [
    same,
    el("moved", 9, { index: "a1", x: 500 }),
    el("removed", 6, { index: "a2", isDeleted: true }),
    el("added", 3, { index: "a3" }),
  ]
  const version = [
    el("same", 2, { index: "a0" }),
    el("moved", 4, { index: "a1", x: 10 }),
    el("removed", 5, { index: "a2" }),
    el("purged", 7, { index: "a3" }),
  ]
  const next = withVersion(canvas, version)

  // Untouched elements are not edits.
  expect(next.find(({ id }) => id === "same")).toBe(same)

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

test("a restore changes nothing about what was deleted long ago", () => {
  const long = (id: string, index: string) =>
    el(id, 5, { index, isDeleted: true, text: "salaries", updated: 1 })
  const canvas = [
    long("old-first", "a0"),
    el("one", 3, { index: "a1", x: 90 }),
    // The same place as something the version brings back.
    long("old-tie", "a2"),
    el("later", 1, { index: "a3" }),
    long("old-last", "a9"),
  ]
  const version = [
    el("one", 1, { index: "a1", x: 10 }),
    el("two", 1, { index: "a2" }),
    el("three", 1, { index: "a4" }),
  ]
  const before = structuredClone(canvas)

  // What Excalidraw does with every scene it is given.
  const scene = syncInvalidIndices(withVersion(canvas, version))

  for (const id of ["old-first", "old-tie", "old-last"])
    expect(scene.find((e) => e.id === id)).toEqual(
      before.find((e) => e.id === id),
    )
  // In the version's order, with what is gone still in between.
  expect(live(scene)).toEqual(["one", "two", "three"])
  expect(scene.map(({ index }) => index)).toEqual(
    scene.map(({ index }) => index).sort(),
  )
})
