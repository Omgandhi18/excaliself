import { expect, test, vi } from "vitest"
import { selectedParts } from "./wireframe"

vi.mock("@excalidraw/excalidraw", () => ({}))

const el = (
  id: string,
  type = "rectangle",
  extra: { frameId?: string; containerId?: string } = {},
) => ({ id, type, frameId: null, ...extra })

const scene = [
  el("screen", "frame"),
  el("button", "rectangle", { frameId: "screen" }),
  el("label", "text", { frameId: "screen", containerId: "button" }),
  el("box"),
  el("box-label", "text", { containerId: "box" }),
  el("other"),
]
const pick = (...ids: string[]) => {
  const { elements, frame } = selectedParts(
    scene,
    Object.fromEntries(ids.map((id) => [id, true])),
  )
  return { ids: elements.map(({ id }) => id), frame: frame?.id ?? null }
}

test("a picked frame brings what is in it, and cuts the picture", () => {
  expect(pick("screen")).toEqual({
    ids: ["screen", "button", "label"],
    frame: "screen",
  })
})

test("picked shapes bring their labels", () => {
  expect(pick("box")).toEqual({ ids: ["box", "box-label"], frame: null })
  // More than the frame: the picture can't be cut to it.
  expect(pick("screen", "other")).toEqual({
    ids: ["screen", "button", "label", "other"],
    frame: null,
  })
})

test("nothing picked stands for the whole canvas", () => {
  expect(pick().ids).toHaveLength(scene.length)
})
