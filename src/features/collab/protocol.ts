// Room wire protocol: plain JSON, no E2E envelope. Hand-written guards, not a
// schema library, to keep cursor parsing cheap and the guest bundle small.

import {
  type OwnWorkshop,
  parseGuestKey,
  parseNotes,
  parseOwnWorkshop,
  parseWorkshopAction,
  parseWorkshopView,
  type WorkshopAction,
  type WorkshopNote,
  type WorkshopView,
} from "@/features/workshop/protocol"

export const ROOM_TOPIC = "room"

/** 4xxx codes reach the page intact; a refused upgrade is an opaque 1006. */
export const ROOM_FULL_CLOSE_CODE = 4029

/** Dead link. The client stops retrying on this code. */
export const LINK_DEAD_CLOSE_CODE = 4010

export const LINK_DEAD_CLOSE_REASON = "Link no longer active"

/**
 * The drawing was trashed. Sent only to members who can see it; the reason is
 * who trashed it, empty on the trasher's own tabs. Final, like a dead link.
 */
export const DRAWING_TRASHED_CLOSE_CODE = 4011

/** The stored scene can't be parsed, so a Room could never save. Also final. */
export const SCENE_UNREADABLE_CLOSE_CODE = 4022

export const SCENE_UNREADABLE_CLOSE_REASON = "Stored scene unreadable"

/** Excalidraw's `Collaborator["color"]` shape. */
export type ParticipantColor = { background: string; stroke: string }

/** `connectionId` is random per socket, never a userId, so nothing leaks to guests. */
export type Participant = {
  connectionId: string
  name: string
  color: ParticipantColor
  isGuest: boolean
  /** A member's SSO profile picture. Null for guests and members without one. */
  image: string | null
}

export type PointerUpdate = {
  pointer: { x: number; y: number; tool: "pointer" | "laser" }
  button: "up" | "down"
  selectedElementIds: Record<string, true>
}

/** Only the merge fields are typed; the rest passes through untouched. */
export type SceneElement = {
  id: string
  version: number
  versionNonce: number
  /** Fractional index. Null on pre-index elements. */
  index?: string | null
  isDeleted?: boolean
  [key: string]: unknown
}

/** Excalidraw's `SceneBounds`, restated so the server needn't import it. */
export type SceneBounds = readonly [number, number, number, number]

/** Who presents to the Room now, and the frame they are on. */
export type Presentation = { connectionId: string; slideId: string }

/** What someone in the call sends: their voice, their screen, or neither. */
export type CallPresence = { mic: boolean; screen: boolean }

/**
 * Everyone in a call sends their voice and screen to everyone else, as no
 * server mixes them. Past this, a usual home upload can't keep up.
 */
export const MAX_CALL_PARTICIPANTS = 6

export type CallMember = CallPresence & { connectionId: string }

/** A STUN or TURN server, as `RTCPeerConnection` takes it. */
export type IceServer = {
  urls: string | string[]
  username?: string
  credential?: string
}

/** What two people in a call tell each other to connect directly. */
export type Signal =
  | { description: { type: "offer" | "answer"; sdp: string } }
  | {
      candidate: {
        candidate: string
        sdpMid: string | null
        sdpMLineIndex: number | null
        usernameFragment: string | null
      }
    }

export type ClientMessage =
  /** Sent once on open with the guest's stored name, and their secret key. */
  | { type: "JOIN"; payload: { name: string; key?: string } }
  | { type: "MOUSE_LOCATION"; payload: PointerUpdate }
  /** A delta of changed elements. `seq` numbers the frame for its SCENE_ACK. */
  | {
      type: "SCENE_UPDATE"
      payload: { elements: SceneElement[]; seq?: number }
    }
  /** Who this tab is following now; null when it stopped. */
  | { type: "USER_FOLLOW"; payload: { followedConnectionId: string | null } }
  /** Sent only while someone is following this tab. */
  | { type: "USER_VISIBLE_SCENE_BOUNDS"; payload: { bounds: SceneBounds } }
  /** The slide this tab presents to the Room now; null when it stopped. */
  | { type: "PRESENT"; payload: { slideId: string | null } }
  /** Joins the Room's call, or changes what this tab sends; null leaves. */
  | { type: "CALL"; payload: { state: CallPresence | null } }
  /** For one other person in the call. The Room passes it on unread. */
  | { type: "SIGNAL"; payload: { to: string; signal: Signal } }
  /**
   * Sent first after a reconnect: this tab's last connection id. The Room may
   * not have noticed yet that the old socket is dead.
   */
  | { type: "RESUME"; payload: { connectionId: string } }
  /** Something this person does in the Room's workshop. */
  | { type: "WORKSHOP"; payload: WorkshopAction }
  /** Empty payload, so every message has the same shape. */
  | { type: "PING"; payload: Record<string, never> }

export type ServerMessage =
  | {
      type: "ROOM_JOINED"
      payload: {
        connectionId: string
        participants: Participant[]
        /** False on a view-only link. */
        canEdit: boolean
        /** Missing when nobody presents. */
        presentation?: Presentation
        /** Missing when there is no call. */
        call?: CallMember[]
        /** Missing when there is no workshop, or it isn't loaded yet. */
        workshop?: WorkshopView
      }
    }
  /** Carries the presentation and the call, which end as people leave, and the workshop. */
  | {
      type: "PARTICIPANTS"
      payload: {
        participants: Participant[]
        /** Missing when nobody presents. */
        presentation?: Presentation
        /** Missing when there is no call. */
        call?: CallMember[]
        /** Missing when there is no workshop. */
        workshop?: WorkshopView
      }
    }
  | {
      type: "MOUSE_LOCATION"
      payload: PointerUpdate & { connectionId: string }
    }
  /**
   * The Room's whole scene, once per join, and the workshop that is stored
   * with it. Until this comes, a roster without a workshop says nothing: the
   * Room may still be loading.
   */
  | {
      type: "SCENE_INIT"
      payload: {
        elements: SceneElement[]
        /** Missing when there is none. */
        workshop?: WorkshopView
        own?: OwnWorkshop
      }
    }
  /** Changed elements; the Room's copy wherever the incoming one lost. */
  | { type: "SCENE_UPDATE"; payload: { elements: SceneElement[] } }
  /**
   * The Room took in this tab's SCENE_UPDATE with that `seq`. A frame that is
   * dropped or refused gets none.
   */
  | { type: "SCENE_ACK"; payload: { seq: number } }
  /** Who is following this tab. */
  | { type: "FOLLOWED_BY"; payload: { connectionIds: string[] } }
  | {
      type: "USER_VISIBLE_SCENE_BOUNDS"
      payload: { connectionId: string; bounds: SceneBounds }
    }
  /** This tab is in the call. Only it gets these, as they can hold a password. */
  | { type: "CALL_JOINED"; payload: { iceServers: IceServer[] } }
  /** `full`, or this seat may not call (any more). */
  | { type: "CALL_REFUSED"; payload: { full: boolean } }
  | { type: "SIGNAL"; payload: { from: string; signal: Signal } }
  /** This person's own notes and votes. Only their tabs get it. */
  | { type: "WORKSHOP_OWN"; payload: OwnWorkshop }
  /** The hidden notes, only to the facilitator's tab that reveals them. */
  | { type: "WORKSHOP_NOTES"; payload: { notes: WorkshopNote[] } }
  /** Keeps traffic flowing both ways for one-way idle timeouts. */
  | { type: "PONG"; payload: Record<string, never> }

/** In code points. */
export const MAX_NAME_LENGTH = 40

/** Excalidraw's ids are 21 characters; imported scenes may bring others. */
const MAX_SLIDE_ID_LENGTH = 128

/** Far more than a session description of one voice and one screen. */
const MAX_SDP_LENGTH = 64_000
const MAX_CANDIDATE_LENGTH = 1_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

/** Clamps a guest's name once here. Null keeps the server's pseudonym. */
export function sanitizeName(value: unknown): string | null {
  if (typeof value !== "string") return null
  // Newlines could fake a second UI line.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
  const trimmed = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim()
  if (!trimmed) return null
  return [...trimmed].slice(0, MAX_NAME_LENGTH).join("")
}

function parsePointerUpdate(payload: unknown): PointerUpdate | null {
  if (!isRecord(payload)) return null
  const { pointer, button, selectedElementIds } = payload
  if (!isRecord(pointer)) return null
  if (!isFiniteNumber(pointer.x) || !isFiniteNumber(pointer.y)) return null
  if (pointer.tool !== "pointer" && pointer.tool !== "laser") return null
  if (button !== "up" && button !== "down") return null

  const selected: Record<string, true> = {}
  if (isRecord(selectedElementIds)) {
    for (const id of Object.keys(selectedElementIds)) selected[id] = true
  }
  return {
    pointer: { x: pointer.x, y: pointer.y, tool: pointer.tool },
    button,
    selectedElementIds: selected,
  }
}

function parseSceneBounds(value: unknown): SceneBounds | null {
  if (!Array.isArray(value) || value.length !== 4) return null
  if (!value.every(isFiniteNumber)) return null
  const [x1, y1, x2, y2] = value as number[]
  return [x1, y1, x2, y2]
}

/** Excalidraw elements nest a few levels; Node 22's JSON.stringify overflows near 10k. */
export const MAX_ELEMENT_DEPTH = 64

export function nestedDeeperThan(value: unknown, depth: number): boolean {
  if (typeof value !== "object" || value === null) return false
  if (depth === 0) return true
  // Plain loops: a freedraw stroke is thousands of [x, y] pairs, and
  // `Object.values` would allocate an array for each.
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const child: unknown = value[i]
      if (typeof child === "object" && nestedDeeperThan(child, depth - 1))
        return true
    }
    return false
  }
  for (const key in value) {
    const child: unknown = value[key as keyof typeof value]
    if (typeof child === "object" && nestedDeeperThan(child, depth - 1))
      return true
  }
  return false
}

/**
 * What the server must not take from a peer: a version where `+1` stops
 * counting or a negative nonce wins every later merge, and a deep value can't
 * be serialized, so the Room could never save or seat anyone again.
 */
function isSafeFromPeer(element: SceneElement): boolean {
  const { version, versionNonce } = element
  return (
    Number.isSafeInteger(version) &&
    version >= 0 &&
    Number.isSafeInteger(versionNonce) &&
    versionNonce >= 0 &&
    !nestedDeeperThan(element, MAX_ELEMENT_DEPTH)
  )
}

/**
 * Checks only what the merge needs; other fields pass so none are lost. One
 * bad entry rejects all, as a half-applied delta makes a scene no client had.
 */
function parseSceneElements(value: unknown): SceneElement[] | null {
  if (!Array.isArray(value)) return null
  const elements: SceneElement[] = []
  for (const entry of value) {
    if (!isRecord(entry)) return null
    const { id, version, versionNonce, index } = entry
    if (typeof id !== "string" || !id) return null
    if (!isFiniteNumber(version) || !isFiniteNumber(versionNonce)) return null
    if (index !== undefined && index !== null && typeof index !== "string")
      return null
    elements.push(entry as SceneElement)
  }
  return elements
}

function parseSceneMessage(payload: Record<string, unknown>) {
  const elements = parseSceneElements(payload.elements)
  return elements === null ? null : { elements }
}

/** Null for anything unrecognized, so garbage or new types are just ignored. */
export function parseClientMessage(raw: string): ClientMessage | null {
  let decoded: unknown
  try {
    decoded = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(decoded)) return null

  if (decoded.type === "PING") return { type: "PING", payload: {} }

  if (decoded.type === "JOIN") {
    if (!isRecord(decoded.payload)) return null
    const name = sanitizeName(decoded.payload.name)
    const key = parseGuestKey(decoded.payload.key)
    return name === null
      ? null
      : { type: "JOIN", payload: { name, ...(key && { key }) } }
  }

  if (decoded.type === "MOUSE_LOCATION") {
    const payload = parsePointerUpdate(decoded.payload)
    return payload === null ? null : { type: "MOUSE_LOCATION", payload }
  }

  if (decoded.type === "SCENE_UPDATE") {
    if (!isRecord(decoded.payload)) return null
    const payload = parseSceneMessage(decoded.payload)
    // Server only: the client stays lenient, as the Room may hold an old stored scene.
    if (!payload?.elements.every(isSafeFromPeer)) return null
    const { seq } = decoded.payload
    return {
      type: "SCENE_UPDATE",
      payload: isFiniteNumber(seq) ? { ...payload, seq } : payload,
    }
  }

  if (decoded.type === "USER_FOLLOW") {
    if (!isRecord(decoded.payload)) return null
    const followedConnectionId = decoded.payload.followedConnectionId
    if (
      typeof followedConnectionId !== "string" &&
      followedConnectionId !== null
    )
      return null
    return { type: "USER_FOLLOW", payload: { followedConnectionId } }
  }

  if (decoded.type === "USER_VISIBLE_SCENE_BOUNDS") {
    if (!isRecord(decoded.payload)) return null
    const bounds = parseSceneBounds(decoded.payload.bounds)
    return bounds === null
      ? null
      : { type: "USER_VISIBLE_SCENE_BOUNDS", payload: { bounds } }
  }

  if (decoded.type === "PRESENT") {
    if (!isRecord(decoded.payload)) return null
    const { slideId } = decoded.payload
    if (slideId === null) return { type: "PRESENT", payload: { slideId } }
    if (typeof slideId !== "string" || !slideId) return null
    if (slideId.length > MAX_SLIDE_ID_LENGTH) return null
    return { type: "PRESENT", payload: { slideId } }
  }

  if (decoded.type === "CALL") {
    if (!isRecord(decoded.payload)) return null
    const { state } = decoded.payload
    if (state === null) return { type: "CALL", payload: { state } }
    if (!isRecord(state)) return null
    return {
      type: "CALL",
      payload: {
        state: { mic: state.mic === true, screen: state.screen === true },
      },
    }
  }

  if (decoded.type === "RESUME") {
    if (!isRecord(decoded.payload)) return null
    const { connectionId } = decoded.payload
    return typeof connectionId === "string"
      ? { type: "RESUME", payload: { connectionId } }
      : null
  }

  if (decoded.type === "WORKSHOP") {
    const action = parseWorkshopAction(decoded.payload)
    return action && { type: "WORKSHOP", payload: action }
  }

  if (decoded.type === "SIGNAL") {
    if (!isRecord(decoded.payload)) return null
    const { to } = decoded.payload
    const signal = parseSignal(decoded.payload.signal)
    return typeof to === "string" && signal
      ? { type: "SIGNAL", payload: { to, signal } }
      : null
  }

  return null
}

const stringOrNull = (value: unknown) =>
  typeof value === "string" ? value : null

/** Rebuilt field by field, so a peer can't pass anything else along. */
function parseSignal(value: unknown): Signal | null {
  if (!isRecord(value)) return null
  const { description, candidate } = value
  if (isRecord(description)) {
    const { type, sdp } = description
    if (type !== "offer" && type !== "answer") return null
    if (typeof sdp !== "string" || sdp.length > MAX_SDP_LENGTH) return null
    return { description: { type, sdp } }
  }
  if (!isRecord(candidate)) return null
  const { sdpMLineIndex } = candidate
  if (typeof candidate.candidate !== "string") return null
  if (candidate.candidate.length > MAX_CANDIDATE_LENGTH) return null
  return {
    candidate: {
      candidate: candidate.candidate,
      sdpMid: stringOrNull(candidate.sdpMid),
      sdpMLineIndex: isFiniteNumber(sdpMLineIndex) ? sdpMLineIndex : null,
      usernameFragment: stringOrNull(candidate.usernameFragment),
    },
  }
}

function parseCall(value: unknown): CallMember[] | null {
  if (!Array.isArray(value)) return null
  return value.flatMap((entry) =>
    isRecord(entry) && typeof entry.connectionId === "string"
      ? [
          {
            connectionId: entry.connectionId,
            mic: entry.mic === true,
            screen: entry.screen === true,
          },
        ]
      : [],
  )
}

function parsePresentation(value: unknown): Presentation | null {
  if (!isRecord(value)) return null
  const { connectionId, slideId } = value
  return typeof connectionId === "string" && typeof slideId === "string"
    ? { connectionId, slideId }
    : null
}

function parseParticipants(value: unknown): Participant[] | null {
  if (!Array.isArray(value)) return null
  const participants: Participant[] = []
  for (const entry of value) {
    if (!isRecord(entry)) return null
    const { connectionId, name, color, isGuest, image } = entry
    if (typeof connectionId !== "string" || typeof name !== "string")
      return null
    if (!isRecord(color)) return null
    if (
      typeof color.background !== "string" ||
      typeof color.stroke !== "string"
    )
      return null
    participants.push({
      connectionId,
      name,
      color: { background: color.background, stroke: color.stroke },
      isGuest: isGuest === true,
      image: typeof image === "string" ? image : null,
    })
  }
  return participants
}

/** Never throws, so a frame from another build can't crash the canvas. */
export function parseServerMessage(raw: string): ServerMessage | null {
  let decoded: unknown
  try {
    decoded = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(decoded)) return null
  if (!isRecord(decoded.payload)) return null
  const payload = decoded.payload

  if (decoded.type === "PONG") return { type: "PONG", payload: {} }

  if (decoded.type === "SCENE_ACK") {
    if (!isFiniteNumber(payload.seq)) return null
    return { type: "SCENE_ACK", payload: { seq: payload.seq } }
  }

  if (decoded.type === "ROOM_JOINED" || decoded.type === "PARTICIPANTS") {
    const participants = parseParticipants(payload.participants)
    if (!participants) return null
    const presentation = parsePresentation(payload.presentation)
    const call = parseCall(payload.call)
    const workshop = parseWorkshopView(payload.workshop)
    const activity = {
      ...(presentation && { presentation }),
      ...(call && { call }),
      ...(workshop && { workshop }),
    }
    if (decoded.type === "PARTICIPANTS")
      return { type: "PARTICIPANTS", payload: { participants, ...activity } }
    if (typeof payload.connectionId !== "string") return null
    return {
      type: "ROOM_JOINED",
      payload: {
        connectionId: payload.connectionId,
        participants,
        canEdit: payload.canEdit !== false,
        ...activity,
      },
    }
  }

  if (decoded.type === "WORKSHOP_OWN")
    return { type: "WORKSHOP_OWN", payload: parseOwnWorkshop(payload) }

  if (decoded.type === "WORKSHOP_NOTES")
    return {
      type: "WORKSHOP_NOTES",
      payload: { notes: parseNotes(payload.notes) },
    }

  if (decoded.type === "CALL_JOINED") {
    // The instance's own setting, which the browser checks when it uses it.
    if (!Array.isArray(payload.iceServers)) return null
    return {
      type: "CALL_JOINED",
      payload: { iceServers: payload.iceServers as IceServer[] },
    }
  }

  if (decoded.type === "CALL_REFUSED")
    return { type: "CALL_REFUSED", payload: { full: payload.full === true } }

  if (decoded.type === "SIGNAL") {
    const signal = parseSignal(payload.signal)
    if (!signal || typeof payload.from !== "string") return null
    return { type: "SIGNAL", payload: { from: payload.from, signal } }
  }

  if (decoded.type === "MOUSE_LOCATION") {
    const pointer = parsePointerUpdate(payload)
    if (!pointer || typeof payload.connectionId !== "string") return null
    return {
      type: "MOUSE_LOCATION",
      payload: { ...pointer, connectionId: payload.connectionId },
    }
  }

  if (decoded.type === "SCENE_INIT" || decoded.type === "SCENE_UPDATE") {
    const scene = parseSceneMessage(payload)
    if (!scene) return null
    if (decoded.type === "SCENE_UPDATE")
      return { type: "SCENE_UPDATE", payload: scene }
    const workshop = parseWorkshopView(payload.workshop)
    return {
      type: "SCENE_INIT",
      payload: {
        ...scene,
        ...(workshop && { workshop, own: parseOwnWorkshop(payload.own) }),
      },
    }
  }

  if (decoded.type === "FOLLOWED_BY") {
    const { connectionIds } = payload
    if (!Array.isArray(connectionIds)) return null
    if (!connectionIds.every((id) => typeof id === "string")) return null
    return { type: "FOLLOWED_BY", payload: { connectionIds } }
  }

  if (decoded.type === "USER_VISIBLE_SCENE_BOUNDS") {
    const bounds = parseSceneBounds(payload.bounds)
    if (!bounds || typeof payload.connectionId !== "string") return null
    return {
      type: "USER_VISIBLE_SCENE_BOUNDS",
      payload: { connectionId: payload.connectionId, bounds },
    }
  }

  return null
}
