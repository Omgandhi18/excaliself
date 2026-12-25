// The browser's side of a call: one direct connection to each other person in
// it, set up over the Room's socket. No media passes through the server.
//
// Joining sends nothing. The microphone is asked for when it is turned on, and
// let go when it is turned off, so the browser's own light tells the truth.

import type {
  CallMember,
  CallPresence,
  ClientMessage,
  IceServer,
  ServerMessage,
  Signal,
} from "@/features/collab/protocol"

export type CallMessage = Extract<
  ServerMessage,
  { type: "CALL_JOINED" | "CALL_REFUSED" | "SIGNAL" }
>

export type CallProblem =
  | "full"
  /** Guests on a view-only link can't call. */
  | "denied"
  /** No microphone, or the person or the browser said no. */
  | "mic"
  /** Browsers give a page a microphone or a screen only over HTTPS. */
  | "insecure"
  | "screen"

export type PeerView = {
  connection: "connecting" | "connected" | "failed"
  audio: MediaStream | null
  screen: MediaStream | null
}

export type CallState = {
  /** `joining`: asked, and the Room hasn't answered. */
  status: "out" | "joining" | "in"
  mic: boolean
  screen: boolean
  /** Everyone else, by connection id. */
  peers: ReadonlyMap<string, PeerView>
}

const OUT: CallState = {
  status: "out",
  mic: false,
  screen: false,
  peers: new Map(),
}

/** Text on a shared screen matters more than motion, and each viewer costs an upload. */
const SCREEN_FRAME_RATE = 15

type Peer = {
  connection: RTCPeerConnection
  /** Gives way when both sides make an offer at once. */
  polite: boolean
  makingOffer: boolean
  ignoringOffer: boolean
  /** Null until this tab first sent that kind; then kept, and only its track changes. */
  senders: { mic: RTCRtpSender | null; screen: RTCRtpSender | null }
  view: PeerView
}

export type Call = ReturnType<typeof createCall>

export function createCall(options: {
  send: (message: ClientMessage) => boolean
  onChange: (state: CallState) => void
  onProblem: (problem: CallProblem) => void
}) {
  const { send, onChange, onProblem } = options
  let state = OUT
  let selfId: string | null = null
  let iceServers: IceServer[] = []
  const peers = new Map<string, Peer>()
  const tracks: {
    mic: MediaStreamTrack | null
    screen: MediaStreamTrack | null
  } = {
    mic: null,
    screen: null,
  }

  const update = (patch: Partial<CallState>) => {
    state = { ...state, ...patch }
    onChange(state)
  }
  const updatePeers = () =>
    update({ peers: new Map([...peers].map(([id, { view }]) => [id, view])) })

  const presence = (): CallPresence => ({
    mic: tracks.mic !== null,
    screen: tracks.screen !== null,
  })
  const announce = () => {
    update(presence())
    send({ type: "CALL", payload: { state: presence() } })
  }

  /** Adds, swaps, or takes away what goes to one person. */
  function sendTrack(peer: Peer, kind: "mic" | "screen") {
    const track = tracks[kind]
    const sender = peer.senders[kind]
    // Swapping needs no new offer; a second sender would add one each time.
    if (sender) void sender.replaceTrack(track).catch(() => {})
    else if (track) peer.senders[kind] = peer.connection.addTrack(track)
  }

  function connectTo(id: string): Peer {
    const existing = peers.get(id)
    if (existing) return existing
    const connection = new RTCPeerConnection({ iceServers })
    const peer: Peer = {
      connection,
      // Both sides compare the same two ids, so exactly one is polite.
      polite: (selfId ?? "") < id,
      makingOffer: false,
      ignoringOffer: false,
      senders: { mic: null, screen: null },
      view: { connection: "connecting", audio: null, screen: null },
    }
    peers.set(id, peer)
    const setView = (patch: Partial<PeerView>) => {
      peer.view = { ...peer.view, ...patch }
      if (peers.get(id) === peer) updatePeers()
    }
    const signal = (signal: Signal) =>
      send({ type: "SIGNAL", payload: { to: id, signal } })

    connection.onnegotiationneeded = async () => {
      try {
        peer.makingOffer = true
        await connection.setLocalDescription()
        sendDescription(connection, signal)
      } catch (error) {
        console.error("[call] could not make an offer", error)
      } finally {
        peer.makingOffer = false
      }
    }
    connection.onicecandidate = ({ candidate }) => {
      if (!candidate) return
      const { sdpMid, sdpMLineIndex, usernameFragment } = candidate
      signal({
        candidate: {
          candidate: candidate.candidate,
          sdpMid,
          sdpMLineIndex,
          usernameFragment,
        },
      })
    }
    connection.ontrack = ({ track }) =>
      setView(
        track.kind === "audio"
          ? { audio: new MediaStream([track]) }
          : { screen: new MediaStream([track]) },
      )
    connection.onconnectionstatechange = () => {
      const { connectionState } = connection
      if (connectionState === "connected") setView({ connection: "connected" })
      if (connectionState !== "failed") return
      setView({ connection: "failed" })
      // A network change can be recovered from. One side asks, or both would
      // answer each other's offers.
      if (!peer.polite) connection.restartIce()
    }
    // Sets the connection up before anyone speaks, so the first words aren't
    // lost and a network that blocks it shows at once.
    if (!peer.polite) connection.createDataChannel("ready")
    sendTrack(peer, "mic")
    sendTrack(peer, "screen")
    updatePeers()
    return peer
  }

  function drop(id: string) {
    peers.get(id)?.connection.close()
    peers.delete(id)
  }

  // The "perfect negotiation" pattern: both sides may offer at any time, and
  // when two offers cross, the polite side takes its own back.
  async function receiveSignal(from: string, signal: Signal) {
    const peer = connectTo(from)
    const { connection } = peer
    try {
      if ("candidate" in signal) {
        await connection.addIceCandidate(signal.candidate).catch((error) => {
          // Of the offer this side ignored.
          if (!peer.ignoringOffer) throw error
        })
        return
      }
      const { description } = signal
      const collides =
        description.type === "offer" &&
        (peer.makingOffer || connection.signalingState !== "stable")
      peer.ignoringOffer = !peer.polite && collides
      if (peer.ignoringOffer) return
      await connection.setRemoteDescription(description)
      if (description.type !== "offer") return
      await connection.setLocalDescription()
      sendDescription(connection, (signal) =>
        send({ type: "SIGNAL", payload: { to: from, signal } }),
      )
    } catch (error) {
      console.error("[call] could not take a signal", error)
    }
  }

  function setTrack(kind: "mic" | "screen", track: MediaStreamTrack | null) {
    tracks[kind]?.stop()
    tracks[kind] = track
    for (const peer of peers.values()) sendTrack(peer, kind)
  }

  /** Closes the connections. What this tab sends stays on, for a rejoin. */
  function disconnect() {
    for (const id of [...peers.keys()]) drop(id)
  }

  function stop() {
    disconnect()
    setTrack("mic", null)
    setTrack("screen", null)
    update(OUT)
  }

  function leave() {
    if (state.status === "out") return
    send({ type: "CALL", payload: { state: null } })
    stop()
  }

  async function turnOn(
    kind: "mic" | "screen",
    capture: (devices: MediaDevices) => Promise<MediaStream>,
  ) {
    const devices: MediaDevices | undefined = navigator.mediaDevices
    if (!devices) return onProblem("insecure")
    let track: MediaStreamTrack
    try {
      ;[track] = (await capture(devices)).getTracks()
    } catch (error) {
      // Closing the screen picker is a change of mind, not a problem.
      const cancelled =
        kind === "screen" &&
        error instanceof DOMException &&
        error.name === "NotAllowedError"
      if (!cancelled) onProblem(kind)
      return
    }
    // Left while the browser was asking.
    if (state.status === "out") return track.stop()
    // Unplugged, or stopped from the browser's own bar.
    track.onended = () => {
      if (tracks[kind] !== track) return
      setTrack(kind, null)
      announce()
    }
    setTrack(kind, track)
    announce()
  }

  function turnOff(kind: "mic" | "screen") {
    setTrack(kind, null)
    announce()
  }

  return {
    join() {
      if (state.status !== "out") return
      update({ status: "joining" })
      send({ type: "CALL", payload: { state: presence() } })
    },
    leave,
    toggleMic: () =>
      tracks.mic
        ? turnOff("mic")
        : turnOn("mic", (devices) =>
            devices.getUserMedia({
              audio: { echoCancellation: true, noiseSuppression: true },
            }),
          ),
    toggleScreen: () =>
      tracks.screen
        ? turnOff("screen")
        : turnOn("screen", async (devices) => {
            const stream = await devices.getDisplayMedia({
              video: { frameRate: { max: SCREEN_FRAME_RATE } },
              audio: false,
            })
            for (const track of stream.getVideoTracks())
              track.contentHint = "detail"
            return stream
          }),

    /** The Room took this tab in, the first time or after an outage. */
    connected(connectionId: string) {
      selfId = connectionId
      // Joined before the connection dropped: the same person, still in it.
      if (state.status !== "out")
        send({ type: "CALL", payload: { state: presence() } })
    },
    /** The others now have this tab under another id, or not at all. */
    disconnected() {
      selfId = null
      if (state.status === "out") return
      disconnect()
      update({ status: "joining", peers: new Map() })
    },
    /** The Room's list of who is in the call. */
    roster(members: readonly CallMember[]) {
      if (state.status !== "in") return
      const others = new Set(
        members
          .map(({ connectionId }) => connectionId)
          .filter((id) => id !== selfId),
      )
      let changed = false
      for (const id of [...peers.keys()]) {
        if (others.has(id)) continue
        drop(id)
        changed = true
      }
      for (const id of others) connectTo(id)
      if (changed) updatePeers()
    },
    receive(message: CallMessage) {
      switch (message.type) {
        case "CALL_JOINED":
          iceServers = message.payload.iceServers
          // Left again before the answer came.
          if (state.status !== "out") update({ status: "in" })
          return
        case "CALL_REFUSED":
          stop()
          onProblem(message.payload.full ? "full" : "denied")
          return
        case "SIGNAL":
          if (state.status === "in")
            void receiveSignal(message.payload.from, message.payload.signal)
          return
        default:
          return message satisfies never
      }
    },
  }
}

function sendDescription(
  { localDescription }: RTCPeerConnection,
  send: (signal: Signal) => void,
) {
  if (!localDescription) return
  const { type, sdp } = localDescription
  if (type === "offer" || type === "answer")
    send({ description: { type, sdp } })
}
