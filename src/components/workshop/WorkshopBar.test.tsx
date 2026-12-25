// The bar on the real `useRoom`, with only the socket and the canvas replaced:
// what happens to notes when the connection goes.

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { SceneElement, ServerMessage } from "@/features/collab/protocol"
import { roomPathForToken } from "@/features/collab/room-url"
import { useRoom } from "@/features/collab/use-room"
import type { WorkshopNote, WorkshopView } from "@/features/workshop/protocol"
import { RECONNECT_MAX_DELAY_MS } from "@/lib/socket/backoff"
import { WorkshopBar } from "./WorkshopBar"

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never" },
  restoreElements: (elements: unknown) => elements,
  reconcileElements: (_local: unknown, remote: unknown) => remote,
}))
vi.mock("@/features/workshop/place-notes", () => ({
  placeNotes: (
    api: { place: (elements: SceneElement[]) => void },
    notes: WorkshopNote[],
  ) => api.place(notes.map(({ id }) => note(id))),
}))

const note = (id: string): SceneElement => ({
  id,
  type: "stickynote",
  version: 1,
  versionNonce: 1,
  index: "a0",
})

const sockets: FakeSocket[] = []
class FakeSocket {
  static readonly OPEN = 1
  readyState = 0
  readonly sent: { type: string; payload: Record<string, unknown> }[] = []
  private readonly listeners = new Map<string, (event: unknown) => void>()
  constructor() {
    sockets.push(this)
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, listener)
  }
  send(frame: string) {
    this.sent.push(JSON.parse(frame))
  }
  open() {
    this.readyState = 1
    this.listeners.get("open")?.({})
  }
  close(code = 1006) {
    if (this.readyState === 3) return
    this.readyState = 3
    this.listeners.get("close")?.({ code, reason: "" })
  }
  receive(message: ServerMessage) {
    this.listeners.get("message")?.({ data: JSON.stringify(message) })
  }
  /** The workshop actions of this kind that this tab sent. */
  actions(kind: string) {
    return this.sent
      .filter(({ type, payload }) => type === "WORKSHOP" && payload.do === kind)
      .map(({ payload }) => payload)
  }
}

/** Excalidraw tells of a change a moment after the scene has it. */
function lateCanvas() {
  let scene: SceneElement[] = []
  const api = {
    scene: () => scene,
    place: (elements: SceneElement[]) => {
      scene = [...scene, ...elements]
    },
    getSceneElementsIncludingDeleted: () => scene,
    getSceneElementsMapIncludingDeleted: () =>
      new Map(scene.map((element) => [element.id, element])),
    getAppState: () => ({ collaborators: new Map() }),
    getFiles: () => ({}),
    addFiles: () => {},
    updateScene: ({ elements }: { elements?: SceneElement[] }) => {
      if (elements) scene = elements
    },
    onUserFollow: () => () => {},
    onEvent: (_name: string, callback: () => void) => {
      callback()
      return () => {}
    },
  }
  return api
}

function Harness({ api }: { api: ReturnType<typeof lateCanvas> }) {
  const room = useRoom({
    room: ROOM,
    source: ROOM,
    name: null,
    excalidrawAPI: api as never,
    onRoomFull: () => {},
    onLinkDead: () => {},
    onSceneUnreadable: () => {},
    storedFileIds: NO_FILES,
  })
  return <WorkshopBar room={room} />
}
const ROOM = roomPathForToken("token")
const NO_FILES: string[] = []

const WORKSHOP: WorkshopView = {
  id: "workshop-1",
  facilitators: [],
  timerMs: null,
  noteCount: 0,
  votesEach: null,
  votes: {},
}
/** Opens the latest socket and joins, as the Room answers. */
function join(
  own: WorkshopNote[] = [],
  { connectionId = "me", workshop = WORKSHOP as WorkshopView | undefined } = {},
) {
  const socket = sockets[sockets.length - 1]
  const participants = [
    {
      connectionId,
      name: "Ada",
      color: { background: "#fff", stroke: "#000" },
      isGuest: false,
      image: null,
    },
  ]
  act(() => {
    socket.open()
    socket.receive({
      type: "ROOM_JOINED",
      payload: { connectionId, participants, canEdit: true },
    })
    const mine = { notes: own, votes: {} }
    socket.receive({
      type: "SCENE_INIT",
      payload: { elements: [], ...(workshop && { workshop, own: mine }) },
    })
    socket.receive({
      type: "PARTICIPANTS",
      payload: { participants, ...(workshop && { workshop }) },
    })
    if (workshop) socket.receive({ type: "WORKSHOP_OWN", payload: mine })
  })
  return socket
}
/** The connection goes, and the next dial is on its way. */
function drop(socket: FakeSocket) {
  act(() => socket.close())
}
const redial = () =>
  act(() => {
    vi.advanceTimersByTime(RECONNECT_MAX_DELAY_MS)
  })

const box = () =>
  screen.getByRole<HTMLTextAreaElement>("textbox", { name: /Write a note/ })
const openNotes = () =>
  fireEvent.click(screen.getByRole("button", { name: /My notes/ }))
const write = (text: string) => {
  fireEvent.change(box(), { target: { value: text } })
  fireEvent.keyDown(box(), { key: "Enter" })
}

beforeEach(() => {
  sockets.length = 0
  vi.useFakeTimers()
  vi.stubGlobal("WebSocket", FakeSocket)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test("a half-written note is still there after the connection dropped", () => {
  render(<Harness api={lateCanvas()} />)
  const socket = join()
  openNotes()
  fireEvent.change(box(), { target: { value: "Builds are" } })
  drop(socket)
  expect(box().value).toBe("Builds are")
  redial()
  join([], { connectionId: "me-2" })
  expect(box().value).toBe("Builds are")
  // Nor does closing the list for a look at the canvas lose it.
  openNotes()
  openNotes()
  expect(box().value).toBe("Builds are")
})

test("a note written without a connection says so, and goes out once it is back", () => {
  render(<Harness api={lateCanvas()} />)
  const socket = join()
  openNotes()
  drop(socket)
  write("Builds are slow")
  expect(screen.getByText("Builds are slow")).toBeDefined()
  expect(screen.getByText("Not sent yet")).toBeDefined()

  redial()
  const back = join([], { connectionId: "me-2" })
  const [sent] = back.actions("note")
  expect(sent).toMatchObject({ text: "Builds are slow" })
  act(() =>
    back.receive({
      type: "WORKSHOP_OWN",
      payload: {
        notes: [{ id: sent.id as string, text: "Builds are slow" }],
        votes: {},
      },
    }),
  )
  expect(screen.queryByText("Not sent yet")).toBeNull()
  expect(back.actions("note")).toHaveLength(1)
})

test("notes the server lost in a crash are sent again, and only those", () => {
  render(<Harness api={lateCanvas()} />)
  const kept = { id: "note-0000000000000001", text: "Kept" }
  const lost = { id: "note-0000000000000002", text: "Lost" }
  const socket = join([kept, lost])
  openNotes()
  drop(socket)
  redial()
  // Restarted from what it had stored some seconds before.
  const back = join([kept], { connectionId: "me-2" })
  expect(back.actions("note")).toEqual([{ do: "note", ...lost }])
  expect(screen.getByText("Lost")).toBeDefined()
})

test("notes don't follow into another workshop", () => {
  render(<Harness api={lateCanvas()} />)
  const socket = join([{ id: "note-0000000000000001", text: "Old" }])
  openNotes()
  drop(socket)
  redial()
  const back = join([], {
    connectionId: "me-2",
    workshop: { ...WORKSHOP, id: "workshop-2" },
  })
  expect(back.actions("note")).toEqual([])
  expect(screen.queryByText("Old")).toBeNull()
})

test("the Room is told that notes are placed only once it has them", async () => {
  const api = lateCanvas()
  render(<Harness api={api} />)
  const socket = join()
  const id = "note-0000000000000001"
  await act(async () =>
    socket.receive({
      type: "WORKSHOP_NOTES",
      payload: { notes: [{ id, text: "Idea" }] },
    }),
  )
  expect(api.scene().map((element) => element.id)).toEqual([id])
  expect(socket.actions("placed")).toEqual([])

  const scene = socket.sent.find(({ type }) => type === "SCENE_UPDATE")
  expect(scene?.payload.elements).toMatchObject([{ id }])
  await act(async () =>
    socket.receive({
      type: "SCENE_ACK",
      payload: { seq: scene?.payload.seq as number },
    }),
  )
  expect(socket.actions("placed")).toEqual([{ do: "placed", ids: [id] }])
})
