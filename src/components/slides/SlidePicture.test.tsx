// The real picture, with only Excalidraw's drawing replaced: what a watcher
// sees while the presenter moves on, and when a slide can't be drawn.

import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { Participant, Presentation } from "@/features/collab/protocol"
import { slideCanvas } from "@/features/slides/render"
import { Presentations } from "./Presentations"

vi.mock("@/features/drawings/export", () => ({ downloadFile: vi.fn() }))
vi.mock("@/features/slides/render", () => ({
  slideCanvas: vi.fn(),
  // As the real one: empty without the frame.
  slideSignature: (api: ExcalidrawImperativeAPI, id: string) =>
    api.getSceneElements().some((element) => element.id === id) ? id : "",
}))

const frame = (id: string) =>
  ({
    id,
    type: "frame",
    x: 0,
    y: 0,
    width: 160,
    height: 90,
    name: id,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
  }) as unknown as ExcalidrawElement
const elements = [frame("one"), frame("two")]
const api = {
  getSceneElements: () => elements,
  getSceneElementsIncludingDeleted: () => elements,
  getAppState: () => ({ viewBackgroundColor: "#ffffff" }),
  getFiles: () => ({}),
  onChange: () => () => {},
} as unknown as ExcalidrawImperativeAPI

const person = (connectionId: string, name: string): Participant => ({
  connectionId,
  name,
  color: { background: "#fa5252", stroke: "#c92a2a" },
  isGuest: false,
  image: null,
})

beforeEach(() => {
  vi.mocked(slideCanvas).mockImplementation(async (_api, id) => {
    const canvas = document.createElement("canvas")
    canvas.dataset.drawn = id
    return canvas
  })
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(cleanup)

function watch(presentation: Presentation) {
  const view = (presentation: Presentation | null) => (
    <Presentations
      excalidrawAPI={api}
      room={{
        self: person("me", "Ada"),
        others: presentation
          ? [person(presentation.connectionId, "Grace")]
          : [],
        presentation,
        present: vi.fn(),
        imagesLoaded: async () => {},
      }}
      drawingName="Roadmap"
      theme="light"
      canEdit
      panelOpen={false}
      onPanelOpenChange={() => {}}
    />
  )
  const { rerender } = render(view(presentation))
  fireEvent.click(screen.getByRole("button", { name: "Watch" }))
  return (next: Presentation | null) => rerender(view(next))
}
/** What is drawn in the show now. */
const drawn = () =>
  [...document.querySelectorAll<HTMLElement>("[role=dialog] canvas")].map(
    (canvas) => canvas.dataset.drawn,
  )

test("a watcher's picture changes when the presenter is back on a new connection", async () => {
  const next = watch({ connectionId: "grace", slideId: "one" })
  await vi.waitFor(() => expect(drawn()).toEqual(["one"]))
  next(null)
  expect(drawn()).toEqual(["one"])
  next({ connectionId: "grace-2", slideId: "one" })
  next({ connectionId: "grace-2", slideId: "two" })
  await vi.waitFor(() => expect(drawn()).toEqual(["two"]))
})

test("a slide that can't be drawn says so, in place of the one before", async () => {
  const next = watch({ connectionId: "grace", slideId: "one" })
  await vi.waitFor(() => expect(drawn()).toEqual(["one"]))

  vi.mocked(slideCanvas).mockRejectedValueOnce(new Error("no memory"))
  next({ connectionId: "grace", slideId: "two" })
  expect(await screen.findByText("This slide can't be shown")).toBeDefined()
  expect(drawn()).toEqual([])

  next({ connectionId: "grace", slideId: "one" })
  await vi.waitFor(() => expect(drawn()).toEqual(["one"]))
  expect(screen.queryByText("This slide can't be shown")).toBeNull()

  // Its frame isn't on this canvas: deleted, or not here yet.
  next({ connectionId: "grace", slideId: "gone" })
  expect(await screen.findByText("This slide can't be shown")).toBeDefined()
  expect(drawn()).toEqual([])
})
