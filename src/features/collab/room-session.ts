// The Room: who is in a shared drawing and its authoritative scene. Deltas
// merge here first; peers hear the Room's ruling, not the sender's claim.

import { TEAM_SPACE } from "@/db/schema"
import {
  type AccessRow,
  canEdit,
  canSee,
  isSharedSpace,
  type MemberSpaces,
} from "@/features/spaces/access"
import type { WorkshopAction } from "@/features/workshop/protocol"
import {
  applyWorkshopAction,
  isFacilitator,
  notesToReveal,
  ownPartOf,
  viewOf,
  type Workshop,
} from "@/features/workshop/workshop"
import { randomId } from "@/lib/random-id"
import {
  SERVER_RESTART_CLOSE_CODE,
  SERVER_RESTART_CLOSE_REASON,
} from "@/lib/socket/shutdown"
import { utf8ByteLength } from "./frame-cap"
import { guestNameForConnection, pickParticipantColor } from "./identity"
import type {
  CallPresence,
  IceServer,
  Participant,
  Presentation,
  SceneElement,
  ServerMessage,
} from "./protocol"
import {
  DRAWING_TRASHED_CLOSE_CODE,
  LINK_DEAD_CLOSE_CODE,
  LINK_DEAD_CLOSE_REASON,
  MAX_CALL_PARTICIPANTS,
  parseClientMessage,
  ROOM_TOPIC,
  SCENE_UNREADABLE_CLOSE_CODE,
  SCENE_UNREADABLE_CLOSE_REASON,
} from "./protocol"
import {
  orderByFractionalIndex,
  reconcileElements,
  shouldDiscardRemoteElement,
} from "./reconcile"
import type { SaveState, StoredScene } from "./scene-store"
import { isSyncableElement } from "./scene-sync"

/** The slice of a crossws `Peer` the room logic uses. */
export interface RoomPeer {
  /** Random per socket. */
  readonly id: string
  /** Bytes queued for this socket that it has not read yet. */
  readonly bufferedAmount: number
  /** Takes the serialized frame, so one frame to many peers is built once. */
  send(frame: string): void
  /** Never echoes to the sender. */
  publish(topic: string, frame: string): void
  subscribe(topic: string): void
  close(code: number, reason: string): void
}

/** From the upgrade. `userId` and `sessionId` are null for guests. */
export type ParticipantIdentity = {
  userId: string | null
  sessionId: string | null
  displayName: string | null
  /** The member's `users.image`. Null for guests. */
  image: string | null
  /**
   * False on a view-only link, or for a view-only member of the drawing's
   * space: the Room drops this seat's scene edits.
   */
  canEdit: boolean
  /** The member's shared spaces at join time. Empty for guests. */
  spaces: MemberSpaces
}

export type SceneLoader = (roomId: string) => Promise<StoredScene>

export type SceneSaver = (
  roomId: string,
  elements: SceneElement[],
  /** From the load, updated by each save. */
  state: SaveState,
  // After a failed save: what was stored, as someone else may have written it.
) => Promise<SceneElement[] | undefined>

/** Trailing write delay; a crash loses at most this much from the db. */
export const ROOM_FLUSH_INTERVAL_MS = 15_000

/**
 * An empty Room whose write keeps failing backs off to this. It never gives
 * up: the Room holds the only copy of those edits.
 */
export const MAX_FLUSH_RETRY_MS = 2 * 60_000

export type Seat = {
  participant: Participant
  peer: RoomPeer
  /** Kept off `participant`, which goes on the wire. */
  userId: string | null
  /** The session the socket joined with, so revoking it ends the seat. */
  sessionId: string | null
  canEdit: boolean
  /** See ParticipantIdentity.spaces. */
  spaces: MemberSpaces
  /** A guest's own secret, which finds their notes after a reconnect. Never sent out. */
  guestKey?: string
  /** Last frame time, for the ghost sweep. */
  lastSeenAt: number
}

export type Room = {
  /** The drawing id. */
  id: string
  /** Keyed by connection id. */
  seats: Map<string, Seat>
  /** Follower connection id → followed connection id. */
  follows: Map<string, string>
  /** The reverse of `follows`. A leader with no followers has no entry. */
  followersByLeader: Map<string, Set<string>>
  /** One at a time: a second presenter waits until the first stops. */
  presentation: Presentation | null
  /** Who is in the call, by connection id, and what they send. */
  call: Map<string, CallPresence>
  /** Stays when people leave, unlike the two above; saved with the scene. */
  workshop: Workshop | null
  /** The registry's clock. */
  now: () => number
  loaded: Promise<void>
  /** The scene, iterated in scene order. */
  elementsById: Map<string, SceneElement>
  /** The newest version in the scene. */
  maxVersion: number
  /** Serialized size of the scene, for the scene cap. */
  bytes: number
  /** What a save needs besides the elements; null until loaded. */
  saveState: SaveState | null
  /** Cached for the live badge and the reserved seat; null until loaded. */
  access: AccessRow | null
  dirty: boolean
  flushTimer: ReturnType<typeof setTimeout> | null
  /** Writes failed in a row. */
  failedFlushes: number
  /** Writes started or waiting their turn. The Room stays until they end. */
  queuedWrites: number
  /** The write in flight; overlapping flushes chain onto it. */
  flushing: Promise<void>
}

/** One Room per drawing, in-memory per process. */
export type RoomRegistry = {
  rooms: Map<string, Room>
  loadScene: SceneLoader
  saveScene: SceneSaver
  /** Injected for the ghost sweep. */
  now: () => number
  /** Set on shutdown: joins are refused from then on. */
  closing: boolean
  /**
   * Goes up whenever access somewhere was taken away or changed, before the
   * seats are checked. A socket whose access was read at an older epoch must
   * read it again before it is seated.
   */
  accessEpoch: number
  /** For the calls in its Rooms. Empty: people reach each other directly or not at all. */
  iceServers: IceServer[]
}

/** The scene as a new array, in scene order. */
export const sceneOf = (room: Room): SceneElement[] => [
  ...room.elementsById.values(),
]

export function createRoomRegistry(
  loadScene: SceneLoader,
  saveScene: SceneSaver,
  now: () => number = () => Date.now(),
): RoomRegistry {
  return {
    rooms: new Map(),
    loadScene,
    saveScene,
    now,
    closing: false,
    accessEpoch: 0,
    iceServers: [],
  }
}

/** Lazy. Concurrent joins share one load promise rather than racing. */
function ensureRoom(registry: RoomRegistry, roomId: string): Room {
  const existing = registry.rooms.get(roomId)
  if (existing) return existing

  const room: Room = {
    id: roomId,
    seats: new Map(),
    follows: new Map(),
    followersByLeader: new Map(),
    presentation: null,
    call: new Map(),
    workshop: null,
    now: registry.now,
    loaded: Promise.resolve(),
    elementsById: new Map(),
    maxVersion: 0,
    bytes: 0,
    saveState: null,
    access: null,
    dirty: false,
    flushTimer: null,
    failedFlushes: 0,
    queuedWrites: 0,
    flushing: Promise.resolve(),
  }
  registry.rooms.set(roomId, room)

  // Drops the Room and hangs up on everyone seated while it loaded.
  const abandon = (code: number, reason: string) => {
    if (registry.rooms.get(roomId) === room) registry.rooms.delete(roomId)
    const seats = [...room.seats.values()]
    clearSeats(room)
    for (const { peer } of seats) peer.close(code, reason)
  }

  room.loaded = registry.loadScene(roomId).then(
    (stored) => {
      // Unreadable JSON would open empty and could never be written back, so
      // every edit in it would be lost. No Room at all instead.
      if (!stored.readable)
        return abandon(
          SCENE_UNREADABLE_CLOSE_CODE,
          SCENE_UNREADABLE_CLOSE_REASON,
        )
      for (const element of stored.elements) {
        room.elementsById.set(element.id, element)
        room.maxVersion = Math.max(room.maxVersion, element.version)
      }
      room.bytes = sceneBytes(sceneOf(room))
      room.saveState = stored.saveState
      room.workshop = stored.saveState.workshop ?? null
      room.access = stored.access
    },
    (error) => {
      // Clients reconnect into a fresh read.
      console.error(`[collab] could not load scene for room ${roomId}`, error)
      abandon(1011, "Scene unavailable")
    },
  )
  return room
}

function disarmFlush(room: Room) {
  if (room.flushTimer === null) return
  clearTimeout(room.flushTimer)
  room.flushTimer = null
}

/** Drops an empty, written Room. Also runs after writes: a leave can race one. */
function reapIfIdle(registry: RoomRegistry, room: Room) {
  if (room.seats.size > 0 || room.dirty || room.queuedWrites > 0) return
  if (registry.rooms.get(room.id) !== room) return
  disarmFlush(room)
  registry.rooms.delete(room.id)
}

function armFlush(registry: RoomRegistry, room: Room) {
  if (room.flushTimer !== null) return
  // With someone in it, a Room always writes on the normal beat.
  const delay =
    room.seats.size > 0
      ? ROOM_FLUSH_INTERVAL_MS
      : Math.min(
          ROOM_FLUSH_INTERVAL_MS * 2 ** Math.max(0, room.failedFlushes - 1),
          MAX_FLUSH_RETRY_MS,
        )
  room.flushTimer = setTimeout(() => {
    room.flushTimer = null
    void flushRoom(registry, room)
  }, delay)
}

function markDirty(registry: RoomRegistry, room: Room) {
  room.dirty = true
  armFlush(registry, room)
}

/** A failed query's message lists its params, which is the whole scene. */
function errorCode(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined
  if (typeof cause === "object" && cause !== null && "code" in cause)
    return String(cause.code)
  return error instanceof Error ? error.name : String(error)
}

/**
 * Writes now if dirty; resolves once landed. Chained on `flushing`, so two
 * read-modify-writes never race and the older one can't land last.
 */
function flushRoom(registry: RoomRegistry, room: Room): Promise<void> {
  disarmFlush(room)
  const { saveState } = room
  // Only a loaded Room gets dirty, so it has a save state by then.
  if (!room.dirty || !saveState) return room.flushing

  room.dirty = false
  room.queuedWrites++
  room.flushing = room.flushing.then(() => {
    // Read inside the chain, so merges during an earlier write ride along.
    saveState.workshop = room.workshop
    return registry.saveScene(room.id, sceneOf(room), saveState).then(
      (stored) => {
        if (stored) adoptStored(room, stored, registry.now())
        room.failedFlushes = 0
        room.queuedWrites--
        reapIfIdle(registry, room)
      },
      (error) => {
        // Still in memory: retry on the throttle. An empty Room stays until it lands.
        console.error(
          `[collab] could not flush room ${room.id}`,
          errorCode(error),
        )
        room.queuedWrites--
        room.failedFlushes++
        // A write waiting behind this one carries the same edits.
        if (room.queuedWrites > 0) return
        room.dirty = true
        armFlush(registry, room)
      },
    )
  })
  return room.flushing
}

/**
 * Shutdown: refuse joins, then end every Room. Edits after the final write
 * are refused, so they stay on the client and are re-sent after the restart.
 */
export async function closeAllRooms(registry: RoomRegistry): Promise<void> {
  registry.closing = true
  await Promise.all(
    [...registry.rooms.keys()].map((roomId) =>
      endRoom(registry, roomId, ({ peer }) =>
        peer.close(SERVER_RESTART_CLOSE_CODE, SERVER_RESTART_CLOSE_REASON),
      ),
    ),
  )
}

/**
 * A seat this far behind, past one full scene still on its way, has stopped
 * reading. Closing it caps what we hold for it.
 */
export const MAX_SEAT_BUFFERED_BYTES = 8 * 1024 * 1024

const frameOf = (message: ServerMessage) => JSON.stringify(message)

const PONG_FRAME = frameOf({ type: "PONG", payload: {} })

/** Fans out to every other seat, then hangs up on seats too far behind. */
function publish(room: Room, peer: RoomPeer, frame: string) {
  peer.publish(ROOM_TOPIC, frame)
  for (const seat of room.seats.values()) closeIfBehind(room, seat.peer)
}

/**
 * Every frame to one seat goes through here. A tab can make the Room answer as
 * often as it likes and never read a word, so each answer checks how much is
 * waiting.
 */
function sendTo(room: Room, peer: RoomPeer, frame: string) {
  if (hungUpOn.has(peer)) return
  peer.send(frame)
  closeIfBehind(room, peer)
}

/** Told to go; they keep their seat until their socket has closed. */
const hungUpOn = new WeakSet<RoomPeer>()

function closeIfBehind(room: Room, peer: RoomPeer) {
  if (peer.bufferedAmount <= room.bytes + MAX_SEAT_BUFFERED_BYTES) return
  if (hungUpOn.has(peer)) return
  hungUpOn.add(peer)
  closeToRejoin(peer)
}

function rosterOf(room: Room): Participant[] {
  return [...room.seats.values()].map((seat) => seat.participant)
}

/** What goes on in the Room besides drawing. Left out while there is none. */
const activityOf = (room: Room) => ({
  presentation: room.presentation ?? undefined,
  call:
    room.call.size > 0
      ? [...room.call].map(([connectionId, state]) => ({
          connectionId,
          ...state,
        }))
      : undefined,
  workshop: workshopOf(room),
})

const workshopOf = (room: Room) =>
  room.workshop
    ? viewOf(room.workshop, facilitatorsOf(room, room.workshop), room.now())
    : undefined

/** The connections of the workshop's facilitator that can still edit. */
const facilitatorsOf = (room: Room, { facilitatorId }: Workshop) =>
  [...room.seats.values()]
    .filter(({ userId, canEdit }) => canEdit && userId === facilitatorId)
    .map(({ participant }) => participant.connectionId)

/**
 * One person, over all their tabs and reconnects. Null for a guest who sent no
 * key: a connection id would do for neither, as it is public and changes.
 */
const personOf = ({ userId, guestKey }: Seat) =>
  userId !== null ? `user:${userId}` : guestKey ? `guest:${guestKey}` : null

/**
 * A tab is back on a new socket, and its old one still has a seat: it died
 * without a close, which only a missed heartbeat tells. What the tab was doing
 * moves to its new seat, and the old one goes, so it can't block its own
 * presentation or fill the call.
 */
function resumeSeat(room: Room, seat: Seat, previousId: string) {
  const { connectionId } = seat.participant
  const previous = room.seats.get(previousId)
  const person = personOf(seat)
  if (!previous || previous === seat || person === null) return
  // Connection ids are public, so anyone could name anyone's.
  if (personOf(previous) !== person) return
  const { presentation } = room
  forgetConnection(room, previousId)
  if (presentation?.connectionId === previousId && seat.canEdit)
    room.presentation = { ...presentation, connectionId }
  closeToRejoin(previous.peer)
  broadcastRoster(seat.peer, room)
}

const sendOwnWorkshop = (room: Room, seat: Seat, refused?: string) =>
  sendTo(
    room,
    seat.peer,
    frameOf({
      type: "WORKSHOP_OWN",
      payload: { ...ownPartOf(room.workshop, personOf(seat)), refused },
    }),
  )

/** Actions that touch no one's part of the workshop but the actor's. */
const OWN_ACTIONS: ReadonlySet<WorkshopAction["do"]> = new Set(["note", "vote"])

function takeWorkshopAction(
  registry: RoomRegistry,
  room: Room,
  seat: Seat,
  action: WorkshopAction,
) {
  const { workshop } = room
  const person = personOf(seat)
  const actor = { userId: seat.userId, canEdit: seat.canEdit, key: person }
  if (action.do === "reveal") {
    // They stay here until this tab says they are in the scene.
    if (workshop && isFacilitator(workshop, actor))
      sendTo(
        room,
        seat.peer,
        frameOf({
          type: "WORKSHOP_NOTES",
          payload: { notes: notesToReveal(workshop) },
        }),
      )
    return
  }
  const next = applyWorkshopAction(workshop, action, actor, {
    now: room.now(),
    has: (id) => {
      const element = room.elementsById.get(id)
      return element !== undefined && !element.isDeleted
    },
    knows: (id) => room.elementsById.has(id),
    newId: randomId,
    isLed: workshop !== null && facilitatorsOf(room, workshop).length > 0,
  })
  if (next === workshop) {
    // Refused, or nothing new: the tab may already show it as done.
    const refused =
      action.do === "note" &&
      action.text !== "" &&
      !ownPartOf(next, person).notes.some(({ id }) => id === action.id)
    sendOwnWorkshop(room, seat, refused ? action.id : undefined)
    return
  }
  room.workshop = next
  markDirty(registry, room)
  // Notes that were lost in a crash are sent again, but only into this same
  // workshop. So it is stored before anyone writes one.
  if (action.do === "start") void flushRoom(registry, room)
  for (const other of room.seats.values())
    if (!OWN_ACTIONS.has(action.do) || personOf(other) === person)
      sendOwnWorkshop(room, other)
  broadcastRoster(seat.peer, room)
}

const rosterFrame = (room: Room) =>
  frameOf({
    type: "PARTICIPANTS",
    payload: { participants: rosterOf(room), ...activityOf(room) },
  })

function broadcastRoster(peer: RoomPeer, room: Room) {
  const frame = rosterFrame(room)
  sendTo(room, peer, frame)
  publish(room, peer, frame)
}

/**
 * Stops a script holding sockets open, not real sessions. The last seat is
 * for someone who can edit; see `joinRoom`. The default of `LIVE_DRAWING_SEATS`.
 */
export const MAX_ROOM_PARTICIPANTS = 25

/** About 3.5 missed heartbeats. */
export const PARTICIPANT_IDLE_TIMEOUT_MS = 90_000

/** How often `sweepSilentParticipants` runs. */
export const PARTICIPANT_SWEEP_INTERVAL_MS = 30_000

/** Drops seats silent past the timeout; returns their peers to close. */
function forgetSilentParticipants(room: Room, now: number): RoomPeer[] {
  const silent: RoomPeer[] = []
  for (const [connectionId, seat] of room.seats) {
    if (now - seat.lastSeenAt < PARTICIPANT_IDLE_TIMEOUT_MS) continue
    forgetConnection(room, connectionId)
    silent.push(seat.peer)
  }
  return silent
}

/** Matches the ws route's eviction close, so a live client rejoins. */
const closeToRejoin = (peer: RoomPeer) => peer.close(1000, "Rejoin")

/**
 * Ghost seats (a socket that died without a close) would hold a seat, the
 * roster and the live badge. Runs on a timer, so nobody has to join first.
 */
export async function sweepSilentParticipants(
  registry: RoomRegistry,
): Promise<void> {
  const now = registry.now()
  await Promise.all(
    [...registry.rooms.values()].map(async (room) => {
      const silent = forgetSilentParticipants(room, now)
      if (silent.length === 0) return
      await settleAfterForget(registry, room)
      for (const peer of silent) closeToRejoin(peer)
    }),
  )
}

/**
 * After seats were dropped without their own close: last-leave if empty,
 * else the new roster. Sent, not published: the dropped peers can't fan out.
 */
async function settleAfterForget(registry: RoomRegistry, room: Room) {
  if (room.seats.size === 0) {
    await flushRoom(registry, room)
    reapIfIdle(registry, room)
    return
  }
  const frame = rosterFrame(room)
  for (const { peer } of room.seats.values()) sendTo(room, peer, frame)
}

function clearSeats(room: Room) {
  room.seats.clear()
  room.follows.clear()
  room.followersByLeader.clear()
  room.presentation = null
  room.call.clear()
}

function forgetConnection(room: Room, connectionId: string) {
  room.seats.delete(connectionId)
  // Every caller sends the new roster, which carries these.
  room.call.delete(connectionId)
  if (room.presentation?.connectionId === connectionId) room.presentation = null

  const wasFollowing = room.follows.get(connectionId) ?? null
  setFollow(room, connectionId, null)
  for (const follower of followersOf(room, connectionId))
    setFollow(room, follower, null)
  if (wasFollowing) sendFollowedBy(room, wasFollowing)
}

export type RoomJoinResult =
  | { status: "ok" }
  | { status: "full" }
  | { status: "closing" }

export async function joinRoom(
  registry: RoomRegistry,
  roomId: string,
  peer: RoomPeer,
  identity: ParticipantIdentity,
  seats: number = MAX_ROOM_PARTICIPANTS,
): Promise<RoomJoinResult> {
  // A Room made now would never get its final write.
  if (registry.closing) return { status: "closing" }

  // Before `ensureRoom`, so a refused join creates no Room and no read.
  const existing = registry.rooms.get(roomId)
  if (existing) {
    // Also swept on join, so a full Room never waits on the timer. The
    // joiner's own roster publish tells the others.
    const silent = forgetSilentParticipants(existing, registry.now())
    for (const peer of silent) closeToRejoin(peer)
    // Everyone else stops one short, so guests and view-only members can't
    // lock out one who can edit the drawing (for a Private one, its creator).
    const isEditor =
      identity.userId !== null &&
      existing.access !== null &&
      canEdit(existing.access, {
        id: identity.userId,
        spaces: identity.spaces,
      })
    const cap = isEditor ? seats : seats - 1
    if (existing.seats.size >= cap) {
      // No joiner publish follows, so tell the others here.
      if (silent.length > 0) await settleAfterForget(registry, existing)
      return { status: "full" }
    }
  }

  const room = ensureRoom(registry, roomId)

  const isGuest = identity.userId === null
  const participant: Participant = {
    connectionId: peer.id,
    // A guest wears a pseudonym until its JOIN arrives.
    name: identity.displayName?.trim() || guestNameForConnection(peer.id),
    color: pickParticipantColor(rosterOf(room).map((p) => p.color)),
    isGuest,
    image: identity.image,
  }
  room.seats.set(peer.id, {
    participant,
    peer,
    userId: identity.userId,
    sessionId: identity.sessionId,
    canEdit: identity.canEdit,
    spaces: identity.spaces,
    lastSeenAt: registry.now(),
  })
  // An empty Room's retry may be minutes away; new edits can't wait for it.
  if (room.dirty && room.seats.size === 1) {
    disarmFlush(room)
    armFlush(registry, room)
  }

  peer.subscribe(ROOM_TOPIC)
  // Presence before the scene read, so avatars never wait on the db.
  sendTo(
    room,
    peer,
    frameOf({
      type: "ROOM_JOINED",
      payload: {
        connectionId: peer.id,
        participants: rosterOf(room),
        canEdit: identity.canEdit,
        ...activityOf(room),
      },
    }),
  )
  publish(room, peer, rosterFrame(room))

  await room.loaded
  const seat = room.seats.get(peer.id)
  if (seat) {
    // The Room keeps stale tombstones to correct tabs with a pre-delete
    // copy; a joiner never needs them.
    const now = registry.now()
    const elements = sceneOf(room).filter((el) => isSyncableElement(el, now))
    const workshop = workshopOf(room)
    sendTo(
      room,
      peer,
      frameOf({
        type: "SCENE_INIT",
        payload: {
          elements,
          ...(workshop && {
            workshop,
            own: ownPartOf(room.workshop, personOf(seat)),
          }),
        },
      }),
    )
  }
  return { status: "ok" }
}

const followersOf = (room: Room, followedId: string) => [
  ...(room.followersByLeader.get(followedId) ?? []),
]

/** The one writer of `follows` and its reverse. Null follows nobody. */
function setFollow(room: Room, followerId: string, followed: string | null) {
  const previous = room.follows.get(followerId)
  if (previous !== undefined) {
    const followers = room.followersByLeader.get(previous)
    followers?.delete(followerId)
    if (followers?.size === 0) room.followersByLeader.delete(previous)
  }
  if (followed === null) {
    room.follows.delete(followerId)
    return
  }
  room.follows.set(followerId, followed)
  const followers = room.followersByLeader.get(followed) ?? new Set()
  room.followersByLeader.set(followed, followers.add(followerId))
}

/** Everyone up this peer's follow chain, so a ring A→B→C→A never loops bounds. */
function upstreamOf(room: Room, peerId: string): Set<string> {
  const upstream = new Set<string>()
  let cursor = room.follows.get(peerId)
  while (cursor && !upstream.has(cursor)) {
    upstream.add(cursor)
    cursor = room.follows.get(cursor)
  }
  return upstream
}

/** A peer relays its viewport only while this list is non-empty. */
function sendFollowedBy(room: Room, followedId: string) {
  const leader = room.seats.get(followedId)
  if (!leader) return
  sendTo(
    room,
    leader.peer,
    frameOf({
      type: "FOLLOWED_BY",
      payload: { connectionIds: followersOf(room, followedId) },
    }),
  )
}

function setFollowTarget(
  room: Room,
  followerId: string,
  target: string | null,
) {
  // Self or absent targets mean "nobody", so clients can't plant bad entries.
  const followed =
    target && target !== followerId && room.seats.has(target) ? target : null
  const previous = room.follows.get(followerId) ?? null
  if (previous === followed) return

  setFollow(room, followerId, followed)

  if (previous) sendFollowedBy(room, previous)
  if (followed) sendFollowedBy(room, followed)
}

/**
 * Starts, moves or ends this peer's presentation. Only one runs at a time, and
 * only someone who can edit gives one, so a visitor on a view-only link can't
 * speak for the drawing.
 */
function setPresentation(room: Room, seat: Seat, slideId: string | null) {
  const { connectionId } = seat.participant
  const current = room.presentation
  if (!seat.canEdit) return
  if (current && current.connectionId !== connectionId) return
  if ((current?.slideId ?? null) === slideId) return
  room.presentation = slideId === null ? null : { connectionId, slideId }
  broadcastRoster(seat.peer, room)
}

/**
 * Members, and guests on a link that lets them edit. A view-only link can be
 * public, so its guests can't listen in.
 */
const mayCall = (seat: Seat) => seat.userId !== null || seat.canEdit

function setCallState(
  registry: RoomRegistry,
  room: Room,
  seat: Seat,
  state: CallPresence | null,
) {
  const { connectionId } = seat.participant
  if (state === null) {
    if (room.call.delete(connectionId)) broadcastRoster(seat.peer, room)
    return
  }
  if (!room.call.has(connectionId)) {
    const full = room.call.size >= MAX_CALL_PARTICIPANTS
    // Answered, or a tab whose permission changed would wait with its
    // microphone on.
    if (full || !mayCall(seat)) {
      sendTo(
        room,
        seat.peer,
        frameOf({ type: "CALL_REFUSED", payload: { full } }),
      )
      return
    }
    // Before the roster, which makes the tab connect to the others.
    sendTo(
      room,
      seat.peer,
      frameOf({
        type: "CALL_JOINED",
        payload: { iceServers: registry.iceServers },
      }),
    )
  }
  room.call.set(connectionId, state)
  broadcastRoster(seat.peer, room)
}

/**
 * Far more edits than one element gets between syncs. A bigger jump could
 * only come from a forged frame that wants to win every later merge. A new
 * id counts from the Room's newest version, as a duplicate keeps its source's.
 */
const MAX_VERSION_JUMP = 2 ** 20

/**
 * Past either cap, a delta that grows the scene is refused whole, unheard.
 * No close: the client would rejoin and resend it. Edits that don't grow
 * the scene still merge.
 */
export const MAX_ROOM_ELEMENTS = 50_000
export const MAX_ROOM_SCENE_BYTES = 20 * 1024 * 1024

/** UTF-8 JSON size per element. Elements are kept by reference, so each is measured once. */
const elementBytes = new WeakMap<SceneElement, number>()

function bytesOf(element: SceneElement): number {
  let bytes = elementBytes.get(element)
  if (bytes === undefined) {
    bytes = utf8ByteLength(JSON.stringify(element))
    elementBytes.set(element, bytes)
  }
  return bytes
}

const sceneBytes = (elements: readonly SceneElement[]) =>
  elements.reduce((total, el) => total + bytesOf(el), 0)

function exceedsLimits(count: number, bytes: number) {
  return count > MAX_ROOM_ELEMENTS || bytes > MAX_ROOM_SCENE_BYTES
}

/** Use the same byte accounting and growth exception as live edits. */
export function exceedsRoomLimits(
  before: readonly SceneElement[],
  after: readonly SceneElement[],
) {
  const bytes = sceneBytes(after)
  return (
    exceedsLimits(after.length, bytes) &&
    (after.length > before.length || bytes > sceneBytes(before))
  )
}

/** The same edit: a merge would keep either. The index can move on its own. */
const isSameEdit = (a: SceneElement, b: SceneElement) =>
  a.version === b.version &&
  a.versionNonce === b.versionNonce &&
  a.index === b.index

/**
 * Merges a delta; others get what changed, the sender only its corrections.
 * Costs the delta's size, unless it adds or moves an element: only then is
 * the whole scene put in order. Stale tombstones go only to a sender who can
 * open the drawing: others never got them, and a guest must not read older
 * deletions. Returns whether the scene changed, or null if it was refused.
 */
function applySceneUpdate(
  room: Room,
  peer: RoomPeer,
  delta: SceneElement[],
  now: number,
): boolean | null {
  const scene = room.elementsById
  const changes: SceneElement[] = []
  const corrections: SceneElement[] = []
  const seen = new Set<string>()
  let bytes = room.bytes
  let added = 0
  let reordered = false
  for (const element of delta) {
    const before = scene.get(element.id)
    if (
      element.version >
      (before?.version ?? room.maxVersion) + MAX_VERSION_JUMP
    )
      continue
    // The first copy in a frame counts.
    if (seen.has(element.id)) continue
    seen.add(element.id)
    if (!before) {
      added++
      reordered = true
    } else if (isSameEdit(before, element)) continue
    else if (shouldDiscardRemoteElement({}, before, element)) {
      corrections.push(before)
      continue
    } else if (before.index !== element.index) reordered = true
    changes.push(element)
    bytes += bytesOf(element) - (before ? bytesOf(before) : 0)
  }

  const count = scene.size + added
  const grows = added > 0 || bytes > room.bytes
  if (grows && exceedsLimits(count, bytes)) return null

  // Replacing a value keeps its place in the Map.
  for (const element of changes) {
    scene.set(element.id, element)
    room.maxVersion = Math.max(room.maxVersion, element.version)
  }
  room.bytes = bytes
  if (reordered) {
    const ordered = orderByFractionalIndex(sceneOf(room))
    room.elementsById = new Map(ordered.map((el) => [el.id, el]))
  }

  const published = changes.filter((el) => isSyncableElement(el, now))
  if (published.length) publish(room, peer, frameOf(sceneUpdate(published)))
  const seat = room.seats.get(peer.id)
  const seesStale = seat !== undefined && seatCanSee(seat, room.access)
  const corrected = seesStale
    ? corrections
    : corrections.filter((el) => isSyncableElement(el, now))
  if (corrected.length) {
    sendTo(room, peer, frameOf(sceneUpdate(corrected)))
  }

  return changes.length > 0
}

/**
 * Takes in what someone else stored between a failed write and its retry, so
 * the next write can't put the older copies back, and shows it to every seat.
 */
function adoptStored(room: Room, stored: SceneElement[], now: number) {
  const newer = stored.filter((element) => {
    const mine = room.elementsById.get(element.id)
    return !mine || shouldDiscardRemoteElement({}, element, mine)
  })
  if (newer.length === 0) return
  // In the order the save merged them, so both hold the same layers.
  const merged = reconcileElements(newer, sceneOf(room), {})
  room.elementsById = new Map(merged.map((el) => [el.id, el]))
  for (const { version } of newer)
    room.maxVersion = Math.max(room.maxVersion, version)
  room.bytes = sceneBytes(merged)
  const shown = newer.filter((el) => isSyncableElement(el, now))
  const frame = frameOf(sceneUpdate(shown))
  for (const { peer } of room.seats.values()) sendTo(room, peer, frame)
}

const sceneUpdate = (elements: SceneElement[]): ServerMessage => ({
  type: "SCENE_UPDATE",
  payload: { elements },
})

/** `evicted`: the seat is gone, so the transport must close to make it rejoin. */
export type FrameOutcome = "ok" | "evicted"

export async function receiveFromPeer(
  registry: RoomRegistry,
  roomId: string,
  peer: RoomPeer,
  raw: string,
): Promise<FrameOutcome> {
  const message = parseClientMessage(raw)
  if (!message) return "ok"

  const room = registry.rooms.get(roomId)
  // Not an eviction: the close hook tidies this up.
  if (!room) return "ok"

  const seat = room.seats.get(peer.id)
  if (!seat) return "evicted"

  // Any frame is proof of life.
  seat.lastSeenAt = registry.now()

  switch (message.type) {
    case "PING":
      // Only seated peers get a PONG, so an evicted client never looks healthy.
      sendTo(room, peer, PONG_FRAME)
      return "ok"

    case "JOIN": {
      // Only guests name themselves.
      const { participant } = seat
      const { key } = message.payload
      // Once: a seat that could change it would be as many voters as it likes.
      if (participant.isGuest && key && !seat.guestKey) {
        seat.guestKey = key
        if (room.workshop) sendOwnWorkshop(room, seat)
      }
      if (!participant.isGuest || participant.name === message.payload.name)
        return "ok"
      seat.participant = { ...participant, name: message.payload.name }
      broadcastRoster(peer, room)
      return "ok"
    }

    case "USER_FOLLOW":
      setFollowTarget(room, peer.id, message.payload.followedConnectionId)
      return "ok"

    case "USER_VISIBLE_SCENE_BOUNDS": {
      const followers = followersOf(room, peer.id)
      if (followers.length === 0) return "ok"
      const upstream = upstreamOf(room, peer.id)
      const frame = frameOf({
        type: "USER_VISIBLE_SCENE_BOUNDS",
        payload: { connectionId: peer.id, bounds: message.payload.bounds },
      })
      for (const followerId of followers) {
        if (upstream.has(followerId)) continue
        const follower = room.seats.get(followerId)
        if (follower) sendTo(room, follower.peer, frame)
      }
      return "ok"
    }

    case "PRESENT":
      setPresentation(room, seat, message.payload.slideId)
      return "ok"

    case "CALL":
      setCallState(registry, room, seat, message.payload.state)
      return "ok"

    case "RESUME":
      resumeSeat(room, seat, message.payload.connectionId)
      return "ok"

    case "WORKSHOP": {
      // It loads with the scene.
      await room.loaded
      const current = room.seats.get(peer.id)
      if (!current) return "evicted"
      takeWorkshopAction(registry, room, current, message.payload)
      return "ok"
    }

    case "SIGNAL": {
      const { to, signal } = message.payload
      // Both in the call: it carries addresses, which others must not get.
      if (!room.call.has(peer.id) || !room.call.has(to)) return "ok"
      const other = room.seats.get(to)
      if (other)
        sendTo(
          room,
          other.peer,
          frameOf({ type: "SIGNAL", payload: { from: peer.id, signal } }),
        )
      return "ok"
    }

    case "SCENE_UPDATE": {
      // Wait for the stored scene, or the merge would drop it.
      await room.loaded
      if (!room.seats.has(peer.id)) return "evicted"
      // A view-only seat watches; its edits never reach the scene.
      if (!room.seats.get(peer.id)?.canEdit) return "ok"
      const { elements, seq } = message.payload
      const changed = applySceneUpdate(room, peer, elements, registry.now())
      if (changed) markDirty(registry, room)
      if (changed !== null && seq !== undefined)
        sendTo(room, peer, frameOf({ type: "SCENE_ACK", payload: { seq } }))
      return "ok"
    }

    case "MOUSE_LOCATION":
      publish(
        room,
        peer,
        frameOf({
          type: "MOUSE_LOCATION",
          payload: { ...message.payload, connectionId: peer.id },
        }),
      )
      return "ok"

    default:
      return message satisfies never
  }
}

export async function leaveRoom(
  registry: RoomRegistry,
  roomId: string,
  peer: RoomPeer,
) {
  const room = registry.rooms.get(roomId)
  if (!room?.seats.has(peer.id)) return
  forgetConnection(room, peer.id)

  // Last one out writes first. `reapIfIdle` keeps the Room on a rejoin or retry.
  if (room.seats.size === 0) {
    await flushRoom(registry, room)
    reapIfIdle(registry, room)
    return
  }
  publish(room, peer, rosterFrame(room))
}

// --- link lifecycle ---
// Everything below runs after its change is committed, and raises
// `accessEpoch` first, even with no Room open: a socket still in its
// handshake read the old access and has no seat to find yet.

const closeAsDead = (peer: RoomPeer) =>
  peer.close(LINK_DEAD_CLOSE_CODE, LINK_DEAD_CLOSE_REASON)

/**
 * Stop, regenerate and member deletion end here: freeze, write, then hang up.
 * The awaited write lets the owner resume autosave once the mutation resolves.
 */
export function terminateRoom(
  registry: RoomRegistry,
  roomId: string,
): Promise<void> {
  return endRoom(registry, roomId, ({ peer }) => closeAsDead(peer))
}

/** Close reasons are capped at 123 UTF-8 bytes. */
const MAX_CLOSE_REASON_BYTES = 123

/** Cuts whole code points, so a long name never splits a character. */
function toCloseReason(text: string): string {
  const encoder = new TextEncoder()
  let reason = ""
  let bytes = 0
  for (const char of text) {
    bytes += encoder.encode(char).length
    if (bytes > MAX_CLOSE_REASON_BYTES) break
    reason += char
  }
  return reason
}

/**
 * The drawing was trashed: ends its Room like `terminateRoom`. Members who can
 * see the drawing learn who trashed it; everyone else gets the dead-link close,
 * so nothing reaches a guest.
 */
export function trashRoom(
  registry: RoomRegistry,
  roomId: string,
  trasher: { userId: string; name: string },
): Promise<void> {
  const reason = toCloseReason(trasher.name)
  return endRoom(registry, roomId, (seat, access) => {
    const { peer, userId } = seat
    if (!seatCanSee(seat, access)) return closeAsDead(peer)
    // The trasher's own tabs need no name.
    peer.close(
      DRAWING_TRASHED_CLOSE_CODE,
      userId === trasher.userId ? "" : reason,
    )
  })
}

/**
 * A Share link stopped or regenerated. A Private drawing's Room ends with it;
 * a shared drawing's Room needs no link, so only the space's members stay.
 */
export async function endLinkRoom(
  registry: RoomRegistry,
  roomId: string,
): Promise<void> {
  registry.accessEpoch++
  const room = registry.rooms.get(roomId)
  if (!room) return
  // `access` is read once the scene has loaded.
  await room.loaded
  const { access } = room
  if (access && isSharedSpace(access.space))
    return evictSeats(
      registry,
      room,
      (seat) =>
        !seatCanSee(seat, access) ||
        // A view-only member who could edit through the link.
        (seat.canEdit && !seatCanEdit(seat, access)),
    )
  return terminateRoom(registry, roomId)
}

/**
 * The drawing moved to a shared space. Its Room, if live, keeps guests and
 * the space's members; the cached access changes, so the Live badge, the
 * seat cap and later link changes treat it as shared. Members outside the
 * space, who came in by a members link, rejoin and are refused. Members whose
 * seat is read-only, or who can only view the new space, rejoin too, so every
 * seat gets the new space's permission.
 */
export async function moveRoomToSpace(
  registry: RoomRegistry,
  roomId: string,
  space: string,
): Promise<void> {
  registry.accessEpoch++
  const room = registry.rooms.get(roomId)
  if (!room) return
  await room.loaded
  if (!room.access) return
  const access = { ...room.access, space }
  room.access = access
  await evictSeats(
    registry,
    room,
    (seat) =>
      seat.userId !== null && (!seat.canEdit || !seatCanEdit(seat, access)),
    closeToRejoin,
  )
}

/**
 * The live scene of a drawing's Room, newer than the stored one. Null when no
 * Room is open, or when it failed to load: that drops it from the registry.
 */
export async function roomElements(
  registry: RoomRegistry,
  roomId: string,
): Promise<SceneElement[] | null> {
  const room = registry.rooms.get(roomId)
  if (!room) return null
  await room.loaded
  return registry.rooms.get(roomId) === room ? sceneOf(room) : null
}

/** Whether a seat's member can open the drawing; never true for a guest. */
const seatCanSee = (seat: Seat, access: AccessRow | null): boolean =>
  seat.userId !== null &&
  access !== null &&
  canSee(access, { id: seat.userId, spaces: seat.spaces })

/** Whether they can edit it without a Share link; never true for a guest. */
const seatCanEdit = (seat: Seat, access: AccessRow | null): boolean =>
  seat.userId !== null &&
  access !== null &&
  canEdit(access, { id: seat.userId, spaces: seat.spaces })

/** Freeze, write, then hang up each seat with `hangUp`. */
async function endRoom(
  registry: RoomRegistry,
  roomId: string,
  hangUp: (seat: Seat, access: AccessRow | null) => void,
): Promise<void> {
  registry.accessEpoch++
  const room = registry.rooms.get(roomId)
  if (!room) return

  // Queue behind edits still waiting on the load, so the flush carries them.
  await room.loaded

  // Clear seats before the flush: that freezes the scene the write sees.
  // Peers are captured first, so their close hooks find nothing to flush.
  const seats = [...room.seats.values()]
  clearSeats(room)

  await flushRoom(registry, room)
  reapIfIdle(registry, room)

  for (const seat of seats) hangUp(seat, room.access)
}

/**
 * Closes the sockets a link that tightens to members no longer admits:
 * guests, and members outside Team who can't open the drawing. Reads
 * `seat.userId` from the upgrade, never the wire-facing `isGuest`.
 */
export async function evictNonMembers(
  registry: RoomRegistry,
  roomId: string,
): Promise<void> {
  registry.accessEpoch++
  const room = registry.rooms.get(roomId)
  if (!room) return

  // As in `terminateRoom`: let queued strokes merge first.
  await room.loaded

  const { access } = room
  await evictSeats(
    registry,
    room,
    (seat) => !seat.spaces.has(TEAM_SPACE) && !seatCanSee(seat, access),
  )
}

/**
 * A link's permission changed: its visitors rejoin, and the join reads the
 * new one. Members who can edit the drawing without it keep their seats.
 */
export async function rejoinLinkVisitors(
  registry: RoomRegistry,
  roomId: string,
): Promise<void> {
  registry.accessEpoch++
  const room = registry.rooms.get(roomId)
  if (!room) return
  await room.loaded
  const { access } = room
  await evictSeats(
    registry,
    room,
    (seat) => !seatCanEdit(seat, access),
    closeToRejoin,
  )
}

/**
 * A member was deleted: closes their seats in every Room at once. Their
 * queued frames then find no seat, so nothing they send is merged.
 */
export async function evictUser(
  registry: RoomRegistry,
  userId: string,
): Promise<void> {
  registry.accessEpoch++
  await Promise.all(
    [...registry.rooms.values()].map((room) =>
      evictSeats(registry, room, (seat) => seat.userId === userId),
    ),
  )
}

/**
 * A member joined or left a shared space, or their permission in one changed:
 * closes all their seats. Each rejoin reads their spaces again, so no seat keeps a stale copy or permission.
 */
export async function rejoinUser(
  registry: RoomRegistry,
  userId: string,
): Promise<void> {
  registry.accessEpoch++
  await Promise.all(
    [...registry.rooms.values()].map((room) =>
      evictSeats(
        registry,
        room,
        (seat) => seat.userId === userId,
        closeToRejoin,
      ),
    ),
  )
}

/**
 * Sessions ended: closes the seats that joined with them. They rejoin, and
 * the join checks the session again.
 */
export async function evictSessions(
  registry: RoomRegistry,
  sessionIds: ReadonlySet<string>,
): Promise<void> {
  registry.accessEpoch++
  await Promise.all(
    [...registry.rooms.values()].map((room) =>
      evictSeats(
        registry,
        room,
        (seat) => seat.sessionId !== null && sessionIds.has(seat.sessionId),
        closeToRejoin,
      ),
    ),
  )
}

/** Drops the picked seats, settles the Room, then hangs up on them. */
async function evictSeats(
  registry: RoomRegistry,
  room: Room,
  pick: (seat: Seat) => boolean,
  hangUp: (peer: RoomPeer) => void = closeAsDead,
) {
  const evicted: RoomPeer[] = []
  for (const [connectionId, seat] of [...room.seats]) {
    if (!pick(seat)) continue
    forgetConnection(room, connectionId)
    evicted.push(seat.peer)
  }
  if (evicted.length === 0) return

  await settleAfterForget(registry, room)
  for (const peer of evicted) hangUp(peer)
}
