import { restoreElements } from "@excalidraw/excalidraw"
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import { expect, test } from "vitest"
import { moveSlide, readSlides, withSlideData } from "./slides"

const frame = (
  id: string,
  x: number,
  y: number,
  extra: Record<string, unknown> = {},
) =>
  ({
    id,
    type: "frame",
    x,
    y,
    width: 160,
    height: 90,
    name: null,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    ...extra,
  }) as unknown as ExcalidrawElement

const ids = (elements: readonly ExcalidrawElement[]) =>
  readSlides(elements).map(({ id }) => id)

test("a new deck reads row by row, though the frames in a row don't line up", () => {
  expect(
    ids([
      frame("below", 0, 300),
      frame("right", 200, 0),
      frame("left", 0, 12),
      frame("magic", 400, 5, { type: "magicframe" }),
      frame("deleted", 0, 0, { isDeleted: true }),
      frame("shape", 0, 0, { type: "rectangle" }),
    ]),
  ).toEqual(["left", "right", "magic", "below"])
})

test("a moved slide keeps its place, and a frame added later comes last", () => {
  const scene = [frame("a", 0, 0), frame("b", 200, 0), frame("c", 400, 0)]
  const moved = withSlideData(scene, moveSlide(readSlides(scene), 2, 0))
  expect(ids(moved)).toEqual(["c", "a", "b"])
  expect(ids([frame("new", -500, -500), ...moved])).toEqual([
    "c",
    "a",
    "b",
    "new",
  ])
  // Down, not only up.
  expect(ids(withSlideData(moved, moveSlide(readSlides(moved), 0, 2)))).toEqual(
    ["a", "b", "c"],
  )
})

test("only frames that change get a new version, and nothing else is lost", () => {
  const scene = [
    frame("a", 0, 0, { customData: { other: 1, slide: { notes: "Hi" } } }),
    frame("b", 200, 0),
  ]
  const [a, b] = withSlideData(
    scene,
    new Map([
      ["a", { skipped: true }],
      ["b", { skipped: false }],
    ]),
  )
  expect(a.version).toBe(2)
  expect(a.customData).toEqual({
    other: 1,
    slide: { notes: "Hi", skipped: true },
  })
  expect(b).toBe(scene[1])
})

test("order, skips, and notes survive a save and load", () => {
  const scene = withSlideData(
    [frame("a", 0, 0), frame("b", 200, 0)],
    new Map([
      ["a", { order: 1, notes: "Say hello" }],
      ["b", { order: 0, skipped: true }],
    ]),
  )
  const loaded = restoreElements(JSON.parse(JSON.stringify(scene)), null)
  expect(readSlides(loaded)).toEqual([
    { id: "b", name: null, skipped: true, notes: "" },
    { id: "a", name: null, skipped: false, notes: "Say hello" },
  ])
})

test("slide data that a peer made up is ignored", () => {
  expect(
    readSlides([
      frame("a", 0, 0, {
        name: "  ",
        customData: { slide: { order: "1", skipped: "yes", notes: {} } },
      }),
      frame("b", 200, 0, { customData: { slide: null } }),
    ]),
  ).toEqual([
    { id: "a", name: null, skipped: false, notes: "" },
    { id: "b", name: null, skipped: false, notes: "" },
  ])
})
