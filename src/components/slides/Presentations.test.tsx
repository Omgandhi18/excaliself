import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react"
import type { ComponentProps } from "react"
import { afterEach, expect, test, vi } from "vitest"
import type { Participant } from "@/features/collab/protocol"
import { Presentations } from "./Presentations"

// Server functions, which open the database.
vi.mock("@/features/drawings/export", () => ({ downloadFile: vi.fn() }))
// jsdom has no canvas to draw a slide on.
vi.mock("./SlidePicture", () => ({
  SlidePicture: ({ slideId, label }: { slideId: string; label: string }) => (
    <div role="img" aria-label={label} data-slide={slideId} />
  ),
}))

afterEach(cleanup)

const frame = (id: string, x: number, slide?: Record<string, unknown>) =>
  ({
    id,
    type: "frame",
    x,
    y: 0,
    width: 160,
    height: 90,
    name: `Frame ${id}`,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    ...(slide && { customData: { slide } }),
  }) as unknown as ExcalidrawElement

const person = (connectionId: string, name: string): Participant => ({
  connectionId,
  name,
  color: { background: "#fa5252", stroke: "#c92a2a" },
  isGuest: false,
  image: null,
})
const ME = person("me", "Ada")
const GRACE = person("grace", "Grace")

type Props = ComponentProps<typeof Presentations>

function setup(room: Partial<Props["room"]> = {}, props: Partial<Props> = {}) {
  const elements = [
    frame("a", 0, { notes: "Say hello" }),
    frame("b", 200, { skipped: true }),
    frame("c", 400),
  ]
  const api = {
    getSceneElements: () => elements,
    getSceneElementsIncludingDeleted: () => elements,
    getAppState: () => ({ viewBackgroundColor: "#ffffff" }),
    getFiles: () => ({}),
    onChange: () => () => {},
    updateScene: vi.fn(),
    setViewport: vi.fn(),
  }
  const present = vi.fn()
  const all = (room: Partial<Props["room"]>): Props => ({
    excalidrawAPI: api as unknown as ExcalidrawImperativeAPI,
    room: {
      self: null,
      others: [],
      presentation: null,
      present,
      imagesLoaded: async () => {},
      ...room,
    },
    drawingName: "Roadmap",
    theme: "light",
    canEdit: true,
    panelOpen: true,
    onPanelOpenChange: () => {},
    ...props,
  })
  const { rerender } = render(<Presentations {...all(room)} />)
  return {
    api,
    present,
    withRoom: (next: Partial<Props["room"]>) =>
      rerender(<Presentations {...all(next)} />),
  }
}

const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }))
const show = () => screen.getByRole("dialog")
const slideOnShow = () =>
  within(show()).getByRole("img").getAttribute("data-slide")

test("presenting goes over the slides that aren't skipped, by key", () => {
  const { present } = setup()
  click("Present")
  expect(slideOnShow()).toBe("a")
  expect(within(show()).getByText("1 of 2")).toBeDefined()

  fireEvent.keyDown(show(), { key: "ArrowRight" })
  expect(slideOnShow()).toBe("c")
  // Nothing after the last one.
  fireEvent.keyDown(show(), { key: " " })
  expect(slideOnShow()).toBe("c")
  fireEvent.keyDown(show(), { key: "Home" })
  expect(slideOnShow()).toBe("a")

  expect(screen.queryByText("Say hello")).toBeNull()
  fireEvent.keyDown(show(), { key: "n" })
  expect(within(show()).getByText("Say hello")).toBeDefined()

  click("Exit")
  expect(screen.queryByRole("dialog")).toBeNull()
  // Never told the Room.
  expect(present).not.toHaveBeenCalled()
})

test("presenting live tells the Room each slide, and when it stops", () => {
  const { present } = setup({ self: ME })
  click("Present live")
  expect(present.mock.calls).toEqual([["a"]])
  fireEvent.keyDown(show(), { key: "ArrowRight" })
  expect(present.mock.calls).toEqual([["a"], ["c"]])
  click("Exit")
  expect(present).toHaveBeenLastCalledWith(null)
})

test("without a Room, or without edit permission, there is no live button", () => {
  setup()
  expect(screen.queryByRole("button", { name: "Present live" })).toBeNull()
  cleanup()
  setup({ self: ME }, { canEdit: false })
  expect(screen.queryByRole("button", { name: "Present live" })).toBeNull()
  expect(screen.getByRole("button", { name: "Present" })).toBeDefined()
})

test("while someone presents, others are asked and can't take over", () => {
  const presentation = { connectionId: "grace", slideId: "a" }
  const { withRoom } = setup({ self: ME, others: [GRACE], presentation })
  expect(screen.queryByRole("dialog")).toBeNull()
  const live = screen.getByRole<HTMLButtonElement>("button", {
    name: "Present live",
  })
  expect(live.disabled).toBe(true)

  click("Watch")
  expect(slideOnShow()).toBe("a")
  // The presenter turns the slides.
  fireEvent.keyDown(show(), { key: "ArrowRight" })
  expect(slideOnShow()).toBe("a")
  withRoom({
    self: ME,
    others: [GRACE],
    presentation: { ...presentation, slideId: "c" },
  })
  expect(slideOnShow()).toBe("c")

  // Gone: the last slide stays, and a return carries on.
  withRoom({ self: ME, others: [], presentation: null })
  expect(slideOnShow()).toBe("c")
  expect(within(show()).getByText("The presentation ended")).toBeDefined()
  const back = person("grace-2", "Grace")
  withRoom({
    self: ME,
    others: [back],
    presentation: { connectionId: "grace-2", slideId: "a" },
  })
  expect(slideOnShow()).toBe("a")
  expect(screen.queryByText("The presentation ended")).toBeNull()
})

test("an invitation that was closed stays closed for that presentation", () => {
  const presentation = { connectionId: "grace", slideId: "a" }
  const { withRoom } = setup({ self: ME, others: [GRACE], presentation })
  click("Dismiss")
  withRoom({
    self: ME,
    others: [GRACE],
    presentation: { ...presentation, slideId: "c" },
  })
  expect(screen.queryByRole("button", { name: "Watch" })).toBeNull()
})

test("those who can only view see the deck, but not the notes or the tools", () => {
  setup({ self: ME }, { canEdit: false })
  click("Go to Frame a")
  expect(screen.queryByRole("textbox")).toBeNull()
  expect(screen.queryByRole("button", { name: /^Skip/ })).toBeNull()
})

test("notes reach the canvas as they are typed", () => {
  const { api } = setup()
  click("Go to Frame a")
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Hi" } })
  const { elements } = api.updateScene.mock.calls[0][0]
  expect(elements[0].customData.slide).toEqual({ notes: "Hi" })
  expect(elements[2].version).toBe(1)
})
