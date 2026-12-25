import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { ClientMessage } from "@/features/collab/protocol"
import { type CallProblem, type CallState, createCall } from "./call"

/** Enough of a connection to see what the call asks of it. */
class FakeConnection {
  static all: FakeConnection[] = []
  signalingState = "stable"
  connectionState = "new"
  localDescription: { type: string; sdp: string } | null = null
  channels: string[] = []
  added: MediaStreamTrack[] = []
  replaced: (MediaStreamTrack | null)[] = []
  remote: unknown[] = []
  closed = false
  restarted = 0
  onnegotiationneeded: (() => Promise<void>) | null = null
  onconnectionstatechange: (() => void) | null = null
  constructor(readonly config: RTCConfiguration) {
    FakeConnection.all.push(this)
  }
  createDataChannel(name: string) {
    this.channels.push(name)
  }
  addTrack(track: MediaStreamTrack) {
    this.added.push(track)
    return {
      replaceTrack: async (next: MediaStreamTrack | null) => {
        this.replaced.push(next)
      },
    }
  }
  async setLocalDescription() {
    const answering = this.signalingState === "have-remote-offer"
    this.localDescription = { type: answering ? "answer" : "offer", sdp: "me" }
    this.signalingState = answering ? "stable" : "have-local-offer"
  }
  async setRemoteDescription(description: { type: string }) {
    this.remote.push(description)
    this.signalingState =
      description.type === "offer" ? "have-remote-offer" : "stable"
  }
  async addIceCandidate() {}
  restartIce() {
    this.restarted++
  }
  close() {
    this.closed = true
  }
}

const track = (kind = "audio") =>
  ({
    kind,
    stop: vi.fn(),
    onended: null,
    contentHint: "",
  }) as unknown as MediaStreamTrack & { stop: ReturnType<typeof vi.fn> }
const streamOf = (...tracks: MediaStreamTrack[]) => ({
  getTracks: () => tracks,
  getVideoTracks: () => tracks,
})

const getUserMedia = vi.fn()
const getDisplayMedia = vi.fn()

beforeEach(() => {
  FakeConnection.all = []
  vi.stubGlobal("RTCPeerConnection", FakeConnection)
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia, getDisplayMedia },
  })
  getUserMedia.mockReset()
  getDisplayMedia.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

function setup() {
  const sent: ClientMessage[] = []
  const problems: CallProblem[] = []
  let state!: CallState
  const call = createCall({
    send: (message) => sent.push(message) > 0,
    onChange: (next) => {
      state = next
    },
    onProblem: (problem) => problems.push(problem),
  })
  call.connected("me")
  return {
    call,
    sent,
    problems,
    state: () => state,
    states: () =>
      sent.flatMap((message) =>
        message.type === "CALL" ? [message.payload.state] : [],
      ),
    /** Into the call, with these others already in it. */
    enter: (...others: string[]) => {
      call.join()
      call.receive({ type: "CALL_JOINED", payload: { iceServers: [] } })
      call.roster(
        ["me", ...others].map((connectionId) => ({
          connectionId,
          mic: false,
          screen: false,
        })),
      )
    },
  }
}

const offer = (from: string) => ({
  type: "SIGNAL" as const,
  payload: {
    from,
    signal: { description: { type: "offer" as const, sdp: "theirs" } },
  },
})

test("joining connects to everyone else, and asks for no microphone", () => {
  const { call, enter, states, state } = setup()
  // Nothing happens to someone who didn't join.
  call.roster([{ connectionId: "a", mic: true, screen: false }])
  call.receive(offer("a"))
  expect(FakeConnection.all).toHaveLength(0)

  enter("a", "z")
  expect(states()).toEqual([{ mic: false, screen: false }])
  expect(getUserMedia).not.toHaveBeenCalled()
  expect([...state().peers.keys()]).toEqual(["a", "z"])
  // One side of each pair opens the connection.
  expect(FakeConnection.all.map(({ channels }) => channels.length)).toEqual([
    1, 0,
  ])
})

test("the microphone is let go when it is turned off", async () => {
  const { call, enter, states } = setup()
  enter("a")
  const first = track()
  getUserMedia.mockResolvedValueOnce(streamOf(first))
  await call.toggleMic()
  const [connection] = FakeConnection.all
  expect(connection.added).toEqual([first])

  await call.toggleMic()
  expect(first.stop).toHaveBeenCalled()
  // On again: the same sender gets the new track, with no new offer.
  const second = track()
  getUserMedia.mockResolvedValueOnce(streamOf(second))
  await call.toggleMic()
  expect(connection.added).toEqual([first])
  expect(connection.replaced).toEqual([null, second])
  expect(states().map((state) => state?.mic)).toEqual([
    false,
    true,
    false,
    true,
  ])

  // Someone who joins later gets it from the start.
  call.roster(
    ["me", "a", "b"].map((connectionId) => ({
      connectionId,
      mic: false,
      screen: false,
    })),
  )
  expect(FakeConnection.all[1].added).toEqual([second])
})

test("leaving while the browser asks leaves no microphone on", async () => {
  const { call, enter } = setup()
  enter("a")
  const late = track()
  let grant = (_: unknown) => {}
  getUserMedia.mockReturnValueOnce(
    new Promise((resolve) => {
      grant = resolve
    }),
  )
  const asking = call.toggleMic()
  call.leave()
  grant(streamOf(late))
  await asking
  expect(late.stop).toHaveBeenCalled()
  expect(FakeConnection.all[0].closed).toBe(true)
})

test("a refusal turns everything off and says why", async () => {
  const { call, enter, problems, state } = setup()
  enter("a")
  const mic = track()
  getUserMedia.mockResolvedValueOnce(streamOf(mic))
  await call.toggleMic()
  // The link became view-only: the tab rejoins, and the Room says no.
  call.disconnected()
  expect(mic.stop).not.toHaveBeenCalled()
  call.connected("me-2")
  call.receive({ type: "CALL_REFUSED", payload: { full: false } })
  expect(mic.stop).toHaveBeenCalled()
  expect(state().status).toBe("out")
  expect(problems).toEqual(["denied"])
})

test("after an outage it joins again as it was, with new connections", async () => {
  const { call, enter, states, state } = setup()
  enter("a")
  const mic = track()
  getUserMedia.mockResolvedValueOnce(streamOf(mic))
  await call.toggleMic()
  call.disconnected()
  expect(FakeConnection.all[0].closed).toBe(true)
  expect(state().status).toBe("joining")

  call.connected("me-2")
  expect(states().at(-1)).toEqual({ mic: true, screen: false })
  call.receive({ type: "CALL_JOINED", payload: { iceServers: [] } })
  call.roster([{ connectionId: "a", mic: false, screen: false }])
  expect(FakeConnection.all[1].added).toEqual([mic])
})

test("when two offers cross, the polite side gives way and the other doesn't", async () => {
  const { call, enter } = setup()
  // "me" is polite to "z", and not to "a".
  enter("a", "z")
  const [toA, toZ] = FakeConnection.all
  await toA.onnegotiationneeded?.()
  await toZ.onnegotiationneeded?.()
  call.receive(offer("a"))
  call.receive(offer("z"))
  await vi.waitFor(() => expect(toZ.remote).toHaveLength(1))
  expect(toZ.localDescription?.type).toBe("answer")
  expect(toA.remote).toEqual([])
})

test("closing the screen picker is no problem; a blocked microphone is", async () => {
  const { call, enter, problems } = setup()
  enter()
  const denied = new DOMException("no", "NotAllowedError")
  getDisplayMedia.mockRejectedValueOnce(denied)
  await call.toggleScreen()
  expect(problems).toEqual([])
  getUserMedia.mockRejectedValueOnce(denied)
  await call.toggleMic()
  expect(problems).toEqual(["mic"])
  // Plain HTTP: the browser has no devices to offer.
  vi.stubGlobal("navigator", {})
  await call.toggleMic()
  expect(problems).toEqual(["mic", "insecure"])
})

test("stopping the screen from the browser's own bar tells the room", async () => {
  const { call, enter, states, state } = setup()
  enter("a")
  const screen = track("video")
  getDisplayMedia.mockResolvedValueOnce(streamOf(screen))
  await call.toggleScreen()
  expect(state().screen).toBe(true)
  screen.onended?.(new Event("ended"))
  expect(states().at(-1)).toEqual({ mic: false, screen: false })
})

test("a lost connection shows, and one side tries again", () => {
  const { enter, state } = setup()
  enter("a", "z")
  for (const connection of FakeConnection.all) {
    connection.connectionState = "failed"
    connection.onconnectionstatechange?.()
  }
  expect([...state().peers.values()].map((peer) => peer.connection)).toEqual([
    "failed",
    "failed",
  ])
  expect(FakeConnection.all.map(({ restarted }) => restarted)).toEqual([1, 0])
})
