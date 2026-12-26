/**
 * Client half of the room socket. Cursors and scene traffic never touch React
 * state (they fire ~30 Hz); only the roster is state. Reconnects forever.
 */

import {
  CaptureUpdateAction,
  reconcileElements,
  restoreElements,
} from "@excalidraw/excalidraw"
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import type {
  BinaryFiles,
  ExcalidrawImperativeAPI,
  SocketId,
  UserToFollow,
} from "@excalidraw/excalidraw/types"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useCall } from "@/features/call/use-call"
import { SIGNED_OUT_CLOSE_CODE } from "@/features/list-updates/protocol"
import { placeNotes } from "@/features/workshop/place-notes"
import type { WorkshopView } from "@/features/workshop/protocol"
import { toastLostNotes, useWorkshop } from "@/features/workshop/use-workshop"
import { createReconnectBackoff } from "@/lib/socket/backoff"
import { createHeartbeat, type Heartbeat } from "@/lib/socket/heartbeat"
import { toCollaborators } from "./collaborators"
import { createDelivery } from "./delivery"
import { getGuestKey } from "./guest-identity"
import type {
  CallMember,
  ClientMessage,
  Participant,
  PointerUpdate,
  Presentation,
  SceneElement,
  ServerMessage,
} from "./protocol"
import {
  DRAWING_TRASHED_CLOSE_CODE,
  LINK_DEAD_CLOSE_CODE,
  parseServerMessage,
  ROOM_FULL_CLOSE_CODE,
  SCENE_UNREADABLE_CLOSE_CODE,
} from "./protocol"
import { type RoomPath, roomSocketUrl } from "./room-url"
import {
  createSceneBroadcaster,
  SYNC_FULL_SCENE_INTERVAL_MS,
  splitSceneFrames,
} from "./scene-sync"
import { CURSOR_INTERVAL_MS, createDroppableThrottle } from "./throttle"
import { useFollow } from "./use-follow"
import { useRoomFiles } from "./use-room-files"

/** Drop (not queue) cursor/viewport frames past this; they supersede themselves. */
const BACKPRESSURE_BYTES = 8 * 1024

const NO_CALL: CallMember[] = []

/** How often `unsaved` is worked out. */
const UNSAVED_CHECK_MS = 1_000

/** Messages that act on the canvas, so they wait until it has its own scene. */
type CanvasMessage = Extract<
  ServerMessage,
  {
    type:
      | "SCENE_INIT"
      | "SCENE_UPDATE"
      | "FOLLOWED_BY"
      | "USER_VISIBLE_SCENE_BOUNDS"
  }
>

/** What Excalidraw's `onPointerUpdate` hands us; selection comes from appState. */
type PointerMove = Omit<PointerUpdate, "selectedElementIds">

/** Only `reconnecting` shows an indicator; the first dial is under the page loader. */
export type ConnectionStatus =
  | "connecting"
  | "connected"
  | "reconnecting"
  /** Waiting for a seat: still dialing, and joins once there is one. */
  | "full"
  /** Final. */
  | "signed-out"

/** What the presence chrome reads from a room. */
export type RoomPresence = Pick<
  ReturnType<typeof useRoom>,
  "others" | "followedParticipant" | "toggleFollow" | "stopFollowing"
>

export function useRoom(options: {
  /** The Room's address; null keeps the socket closed. */
  room: RoomPath | null
  /** Where this visitor reads the drawing's images, in the Room or not. */
  source: RoomPath
  /** Guest display name; null for members, whose name the server takes from the session. */
  name: string | null
  excalidrawAPI: ExcalidrawImperativeAPI | null
  /** The first join found no seat. Without this, the tab waits for one. */
  onRoomFull?: () => void
  /**
   * The room refused this tab (link dead, drawing trashed); the socket stops
   * and the page re-resolves. `trashedBy` names who trashed it, for members
   * only, and is null on the trasher's own tabs.
   */
  onLinkDead: (trashedBy: string | null) => void
  /** The stored scene is damaged, so no room opens; the socket stops. */
  onSceneUnreadable: () => void
  /** Images the server holds. Must be referentially stable. */
  storedFileIds: readonly string[]
}) {
  const {
    room,
    source,
    name,
    excalidrawAPI,
    onRoomFull,
    onLinkDead,
    onSceneUnreadable,
    storedFileIds,
  } = options

  const [participants, setParticipants] = useState<Participant[]>([])
  const [selfConnectionId, setSelfConnectionId] = useState<string | null>(null)
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>("connecting")
  // From the last join; kept across reconnects so the canvas doesn't flicker.
  const [canEdit, setCanEdit] = useState<boolean | null>(null)
  const [unsaved, setUnsaved] = useState(false)
  const [presentation, setPresentation] = useState<Presentation | null>(null)
  const [callMembers, setCallMembers] = useState(NO_CALL)
  const [lostSession, setLostSession] = useState(false)
  const wasMemberRef = useRef(false)

  const socketRef = useRef<WebSocket | null>(null)
  const broadcasterRef = useRef(createSceneBroadcaster())
  const sceneInitializedRef = useRef(false)
  const deliveryRef = useRef(createDelivery())
  const nextSeqRef = useRef(0)
  /** Waiting in `flushScene`. */
  const flushedRef = useRef<(() => void)[]>([])
  const fullSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pointersRef = useRef(new Map<string, PointerUpdate>())
  const participantsRef = useRef<Participant[]>([])
  const selfConnectionIdRef = useRef<string | null>(null)
  /** The last connection this tab had, for the Room to clear up after. */
  const previousConnectionRef = useRef<string | null>(null)
  /** The slide this tab presents, kept over a reconnect. */
  const presentingRef = useRef<string | null>(null)
  // Refs keep the socket effect keyed on the room only; a rename must not reconnect.
  const apiRef = useRef(excalidrawAPI)
  apiRef.current = excalidrawAPI
  const nameRef = useRef(name)
  nameRef.current = name
  const onRoomFullRef = useRef(onRoomFull)
  onRoomFullRef.current = onRoomFull
  const onLinkDeadRef = useRef(onLinkDead)
  onLinkDeadRef.current = onLinkDead
  const onSceneUnreadableRef = useRef(onSceneUnreadable)
  onSceneUnreadableRef.current = onSceneUnreadable

  // The canvas resets its scene as it finishes loading, after it hands out its
  // API. The room is dialed before that; what it sends for the canvas waits.
  const canvasReadyRef = useRef(false)
  const heldRef = useRef<CanvasMessage[]>([])

  const cursorFrameRef = useRef(0)
  const pushCollaborators = useCallback(() => {
    cancelAnimationFrame(cursorFrameRef.current)
    cursorFrameRef.current = 0
    if (!canvasReadyRef.current) return
    apiRef.current?.updateScene({
      collaborators: toCollaborators({
        participants: participantsRef.current,
        pointers: pointersRef.current,
        selfConnectionId: selfConnectionIdRef.current,
      }),
    })
  }, [])

  /** Cursors of a whole room redraw the canvas once per frame, not per message. */
  const queueCollaborators = useCallback(() => {
    if (cursorFrameRef.current === 0)
      cursorFrameRef.current = requestAnimationFrame(pushCollaborators)
  }, [pushCollaborators])

  const setRoster = useCallback(
    (roster: Participant[]) => {
      participantsRef.current = roster
      setParticipants(roster)
      const present = new Set(roster.map((p) => p.connectionId))
      for (const id of pointersRef.current.keys()) {
        if (!present.has(id)) pointersRef.current.delete(id)
      }
      pushCollaborators()
    },
    [pushCollaborators],
  )

  const sendFrame = useCallback((frame: string) => {
    const socket = socketRef.current
    if (socket?.readyState !== WebSocket.OPEN) return false
    socket.send(frame)
    return true
  }, [])
  const send = useCallback(
    (message: ClientMessage) => sendFrame(JSON.stringify(message)),
    [sendFrame],
  )

  const { state: callState, call } = useCall(send)
  const { workshop, ownWorkshop, workshopChannel } = useWorkshop(send)

  /** What the Room says is going on besides drawing. */
  const setActivity = useCallback(
    (activity: {
      presentation?: Presentation
      call?: CallMember[]
      workshop?: WorkshopView
    }) => {
      setPresentation(activity.presentation ?? null)
      setCallMembers(activity.call ?? NO_CALL)
      call.roster(activity.call ?? NO_CALL)
      workshopChannel.receiveView(activity.workshop ?? null)
    },
    [call, workshopChannel],
  )

  const isBackedUp = useCallback(
    () => (socketRef.current?.bufferedAmount ?? 0) > BACKPRESSURE_BYTES,
    [],
  )

  // Image bytes ride HTTP, not the socket.
  const files = useRoomFiles({
    room,
    source,
    excalidrawAPI,
    storedFileIds,
    reconnecting:
      connectionStatus !== "connecting" && connectionStatus !== "connected",
  })
  const { uploadPending, fetchMissing, flushUploads, imagesLoaded } = files

  const follow = useFollow({ excalidrawAPI, send, isBackedUp })
  const followRef = useRef(follow)
  followRef.current = follow

  /** Splits large scenes so no frame trips the server's size cap. */
  const sendScene = useCallback(
    (elements: SceneElement[]) => {
      let sent = false
      for (const frame of splitSceneFrames(elements, nextSeqRef.current)) {
        nextSeqRef.current = frame.seq + 1
        if (!sendFrame(frame.json)) continue
        deliveryRef.current.sent(frame.seq, frame.elements)
        sent = true
      }
      return sent
    },
    [sendFrame],
  )

  /** Whether this tab has an edit the Room may not have. */
  const isUnsaved = useCallback(() => deliveryRef.current.isUnsaved(), [])

  /** What leaving now could lose: edits, and workshop notes. */
  const hasUnsaved = useCallback(
    () => isUnsaved() || workshopChannel.hasUnsent(),
    [isUnsaved, workshopChannel],
  )

  /** For autosave, while there is no Room; see `createDelivery`. */
  const saving = useCallback(() => deliveryRef.current.saving(), [])

  const settleFlushes = useCallback(() => {
    if (isUnsaved()) return
    for (const resolve of flushedRef.current.splice(0)) resolve()
  }, [isUnsaved])

  /** Resolves once the Room has every edit. Rejects at once with no Room. */
  const flushScene = useCallback(async () => {
    if (socketRef.current === null) throw new Error("Not connected")
    await new Promise<void>((resolve) => {
      flushedRef.current.push(resolve)
      settleFlushes()
    })
  }, [settleFlushes])

  /** Re-sends the full scene once after a broadcast; an idle room stays quiet. */
  const queueFullSync = useCallback(() => {
    if (fullSyncTimerRef.current !== null) return
    fullSyncTimerRef.current = setTimeout(() => {
      fullSyncTimerRef.current = null
      const elements = apiRef.current?.getSceneElementsIncludingDeleted()
      if (elements) sendScene(broadcasterRef.current.full(elements))
    }, SYNC_FULL_SCENE_INTERVAL_MS)
  }, [sendScene])

  // Deltas wait for SCENE_INIT, or the catch-up would skip edits made while
  // dialing.
  const takeEdits = useCallback(
    (elements: readonly OrderedExcalidrawElement[]) => {
      if (canvasReadyRef.current) deliveryRef.current.changed(elements)
      if (!sceneInitializedRef.current) return
      const delta = broadcasterRef.current.delta(elements)
      if (delta && sendScene(delta)) queueFullSync()
    },
    [sendScene, queueFullSync],
  )

  const onChange = useCallback(
    (
      elements: readonly OrderedExcalidrawElement[],
      _appState: unknown,
      files: BinaryFiles,
    ) => {
      uploadPending(elements, files)
      takeEdits(elements)
    },
    [uploadPending, takeEdits],
  )

  /** Restores and reconciles a remote frame, kept out of the undo stack. */
  const applyRemoteScene = useCallback(
    (remote: SceneElement[], isWhole: boolean) => {
      const api = apiRef.current
      if (!api) return null
      // Casts: wire elements are unproven until `restoreElements` validates them.
      const restored = restoreElements(remote as never, null)
      const local = api.getSceneElementsIncludingDeleted()
      // `onChange` lags the scene. After the merge, an edit it hasn't reported
      // yet would pass for part of it and never be sent.
      takeEdits(local)
      // Before the merge, which changes elements in place.
      deliveryRef.current[isWhole ? "joined" : "received"](restored, local)
      const reconciled = reconcileElements(
        local,
        restored as never,
        api.getAppState(),
      )
      deliveryRef.current.merged(reconciled)
      // Before updateScene: it fires onChange synchronously and would echo this merge.
      const behind = broadcasterRef.current.received(remote, reconciled)
      api.updateScene({
        elements: reconciled,
        captureUpdate: CaptureUpdateAction.NEVER,
      })
      // Only these can name an image this tab hasn't seen.
      fetchMissing(remote)
      if (behind) queueFullSync()
      return reconciled
    },
    [fetchMissing, queueFullSync, takeEdits],
  )

  const applyToCanvas = useCallback(
    (message: CanvasMessage) => {
      switch (message.type) {
        case "FOLLOWED_BY":
        case "USER_VISIBLE_SCENE_BOUNDS":
          followRef.current.handleServerMessage(message)
          return

        case "SCENE_INIT": {
          const merged = applyRemoteScene(message.payload.elements, true)
          if (!merged) return
          sceneInitializedRef.current = true
          if (sendScene(broadcasterRef.current.catchUp(merged))) queueFullSync()
          return
        }

        case "SCENE_UPDATE":
          applyRemoteScene(message.payload.elements, false)
          return

        default:
          return message satisfies never
      }
    },
    [applyRemoteScene, sendScene, queueFullSync],
  )

  useEffect(() => {
    if (!excalidrawAPI) return
    const unsubscribe = excalidrawAPI.onEvent("editor:initialize", () => {
      canvasReadyRef.current = true
      deliveryRef.current.open(excalidrawAPI.getSceneElementsIncludingDeleted())
      pushCollaborators()
      for (const message of heldRef.current.splice(0)) applyToCanvas(message)
    })
    return () => {
      unsubscribe()
      canvasReadyRef.current = false
    }
  }, [excalidrawAPI, pushCollaborators, applyToCanvas])

  /** Runs on every close: the room may have restarted, so "seen" state is stale. */
  const forgetConnection = useCallback(() => {
    selfConnectionIdRef.current = null
    setSelfConnectionId(null)
    call.disconnected()
    workshopChannel.disconnected()
    setActivity({})
    pointersRef.current.clear()
    heldRef.current = []
    setRoster([])
    followRef.current.reset()
    if (fullSyncTimerRef.current !== null) {
      clearTimeout(fullSyncTimerRef.current)
      fullSyncTimerRef.current = null
    }
    broadcasterRef.current = createSceneBroadcaster()
    deliveryRef.current.disconnected()
    sceneInitializedRef.current = false
  }, [setRoster, call, setActivity, workshopChannel])

  useEffect(() => {
    if (!room) return

    // Shared across dials so the wait grows over a whole outage.
    const backoff = createReconnectBackoff()
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let disposed = false
    let beat: Heartbeat | null = null
    let everJoined = false

    const connect = () => {
      const socket = new WebSocket(roomSocketUrl(room, window.location))
      socketRef.current = socket
      beat = createHeartbeat({
        ping: () => send({ type: "PING", payload: {} }),
        // Died without a FIN. The browser waits up to a minute for the other
        // side before it fires `close`, so don't.
        onSilent: () => {
          disconnected()
          redial(0)
          socket.close()
        },
      })
      const ownBeat = beat
      // From the dial on: on a dead network that hangs too.
      ownBeat.start()

      const disconnected = () => {
        ownBeat.stop()
        socketRef.current = null
        forgetConnection()
      }
      const redial = (delay: number) => {
        // Still full, as far as anyone knows, until a join lands.
        setConnectionStatus((status) =>
          status === "full" ? status : "reconnecting",
        )
        retryTimer = setTimeout(connect, delay)
      }

      socket.addEventListener("open", () => {
        // A slow dial doesn't count against the open socket.
        ownBeat.stop()
        ownBeat.start()
        const name = nameRef.current
        if (name !== null)
          send({ type: "JOIN", payload: { name, key: getGuestKey() } })
      })

      socket.addEventListener("message", (event) => {
        if (typeof event.data !== "string") return
        const message = parseServerMessage(event.data)
        if (!message) return

        switch (message.type) {
          case "PONG":
            ownBeat.acknowledge()
            return

          case "SCENE_ACK":
            deliveryRef.current.acknowledged(message.payload.seq)
            settleFlushes()
            return

          case "ROOM_JOINED": {
            const { connectionId, participants, canEdit } = message.payload
            // Not on `open`: a server that accepts and then drops the socket
            // must not reset the backoff.
            backoff.reset()
            everJoined = true
            setConnectionStatus("connected")
            setUnsaved(false)
            const isResumed = previousConnectionRef.current !== null
            if (previousConnectionRef.current !== null)
              send({
                type: "RESUME",
                payload: { connectionId: previousConnectionRef.current },
              })
            previousConnectionRef.current = connectionId
            selfConnectionIdRef.current = connectionId
            setSelfConnectionId(connectionId)
            setRoster(participants)
            setCanEdit(canEdit)
            const isGuest = participants.some(
              (p) => p.connectionId === connectionId && p.isGuest,
            )
            if (!isGuest) wasMemberRef.current = true
            setLostSession(isGuest && wasMemberRef.current)
            call.connected(connectionId)
            setActivity(message.payload)
            // Also when it stopped meanwhile: a resumed seat still presents.
            if (presentingRef.current !== null || isResumed)
              send({
                type: "PRESENT",
                payload: { slideId: presentingRef.current },
              })
            return
          }

          case "PARTICIPANTS":
            setRoster(message.payload.participants)
            setActivity(message.payload)
            return

          case "CALL_JOINED":
          case "CALL_REFUSED":
          case "SIGNAL":
            call.receive(message)
            return

          case "WORKSHOP_OWN": {
            const text = workshopChannel.receiveOwn(message.payload)
            const { refused } = message.payload
            // One that is on the canvas was revealed while this tab was away.
            const isPlaced = apiRef.current
              ?.getSceneElementsIncludingDeleted()
              .some(({ id }) => id === refused)
            if (text && !isPlaced) toastLostNotes([text])
            return
          }

          case "WORKSHOP_NOTES": {
            const { notes } = message.payload
            const api = apiRef.current
            if (!api || !sceneInitializedRef.current) return
            placeNotes(api, notes)
            // `onChange` lags the scene: without this the notes would not count
            // as an edit yet, and the flush below would have nothing to wait for.
            takeEdits(api.getSceneElementsIncludingDeleted())
            // Only once the Room has them does it let go of its own copies.
            flushScene().then(
              () =>
                workshopChannel.act({
                  do: "placed",
                  ids: notes.map(({ id }) => id),
                }),
              () => {},
            )
            return
          }

          case "MOUSE_LOCATION": {
            const { connectionId, ...pointer } = message.payload
            pointersRef.current.set(connectionId, pointer)
            queueCollaborators()
            return
          }

          default:
            if (message.type === "SCENE_INIT") {
              const { workshop = null, own } = message.payload
              workshopChannel.joined(workshop, own ?? { notes: [], votes: {} })
            }
            if (!canvasReadyRef.current) heldRef.current.push(message)
            else {
              applyToCanvas(message)
              settleFlushes()
            }
        }
      })

      socket.addEventListener("close", (event: CloseEvent) => {
        // Closes are async: an old socket's close can land after a new one joined.
        if (disposed || socketRef.current !== socket) return
        disconnected()

        // Terminal only before the first join; a rejoining tab may beat the
        // server's release of its old seat and must keep its canvas.
        const isFinal =
          (event.code === ROOM_FULL_CLOSE_CODE && !everJoined) ||
          event.code === SIGNED_OUT_CLOSE_CODE ||
          event.code === LINK_DEAD_CLOSE_CODE ||
          event.code === DRAWING_TRASHED_CLOSE_CODE ||
          event.code === SCENE_UNREADABLE_CLOSE_CODE
        // Nobody is there to talk to, so the microphone goes off.
        if (isFinal) call.leave()
        if (event.code === ROOM_FULL_CLOSE_CODE) {
          // A tab that was in keeps its canvas and the edits on it.
          if (!everJoined && onRoomFullRef.current) {
            onRoomFullRef.current()
            return
          }
          setConnectionStatus("full")
        }
        if (event.code === SIGNED_OUT_CLOSE_CODE) {
          setConnectionStatus("signed-out")
          return
        }
        if (event.code === LINK_DEAD_CLOSE_CODE) {
          onLinkDeadRef.current(null)
          return
        }
        if (event.code === DRAWING_TRASHED_CLOSE_CODE) {
          onLinkDeadRef.current(event.reason || null)
          return
        }
        if (event.code === SCENE_UNREADABLE_CLOSE_CODE) {
          onSceneUnreadableRef.current()
          return
        }

        redial(backoff.next())
      })
      // A close always follows; this only silences the console.
      socket.addEventListener("error", () => {})
    }

    connect()

    return () => {
      disposed = true
      if (retryTimer !== null) clearTimeout(retryTimer)
      beat?.stop()
      socketRef.current?.close()
      socketRef.current = null
      participantsRef.current = []
      previousConnectionRef.current = null
      workshopChannel.reset()
      call.leave()
      forgetConnection()
      // A stopped share must not leave "Reconnecting…" up.
      setConnectionStatus("connecting")
    }
  }, [
    room,
    send,
    setRoster,
    queueCollaborators,
    applyToCanvas,
    forgetConnection,
    settleFlushes,
    call,
    setActivity,
    flushScene,
    takeEdits,
    workshopChannel,
  ])

  // Polled, as edits and answers come too often for React state.
  useEffect(() => {
    if (!room) return
    const timer = setInterval(
      () => setUnsaved(deliveryRef.current.isLate()),
      UNSAVED_CHECK_MS,
    )
    return () => {
      clearInterval(timer)
      setUnsaved(false)
    }
  }, [room])

  // Re-announces a guest rename while the socket is open.
  useEffect(() => {
    if (name !== null)
      send({ type: "JOIN", payload: { name, key: getGuestKey() } })
  }, [name, send])

  const allowCursor = useRef(createDroppableThrottle(CURSOR_INTERVAL_MS))
  const onPointerUpdate = useCallback(
    (move: PointerMove) => {
      const socket = socketRef.current
      if (socket?.readyState !== WebSocket.OPEN) return
      if (isBackedUp()) return
      if (!allowCursor.current()) return
      send({
        type: "MOUSE_LOCATION",
        payload: {
          pointer: move.pointer,
          button: move.button,
          selectedElementIds:
            apiRef.current?.getAppState().selectedElementIds ?? {},
        },
      })
    },
    [send, isBackedUp],
  )

  /** Shows the Room this slide as presented by this tab; null stops. */
  const present = useCallback(
    (slideId: string | null) => {
      presentingRef.current = slideId
      send({ type: "PRESENT", payload: { slideId } })
    },
    [send],
  )

  const others = useMemo(
    () => participants.filter((p) => p.connectionId !== selfConnectionId),
    [participants, selfConnectionId],
  )
  // Null until the join lands.
  const self = useMemo(
    () => participants.find((p) => p.connectionId === selfConnectionId) ?? null,
    [participants, selfConnectionId],
  )

  // Null as soon as the followed person leaves the roster.
  const followedParticipant = useMemo(
    () =>
      others.find((p) => p.connectionId === follow.followedConnectionId) ??
      null,
    [others, follow.followedConnectionId],
  )
  // The canvas reports a pan or zoom that ends the follow only while it has this.
  const userToFollow = useMemo<UserToFollow | null>(
    () =>
      followedParticipant && {
        socketId: followedParticipant.connectionId as SocketId,
        username: followedParticipant.name,
      },
    [followedParticipant],
  )

  const shutOut =
    connectionStatus === "full" || connectionStatus === "signed-out"
  const { onScrollChange, toggleFollow, stopFollowing } = follow
  // Stable, so the canvas's memoized chrome can depend on it.
  return useMemo(
    () => ({
      self,
      others,
      connectionStatus,
      /** No seat or no session, so the canvas is read-only. */
      shutOut,
      /** Null until the first join. Stays true while shut out. */
      canEdit,
      /** The session ended, and an open link let this tab back in as a guest. */
      lostSession,
      /** For the status: `isUnsaved`, once the Room's answer is late. */
      unsaved,
      isUnsaved: hasUnsaved,
      saving,
      flushScene,
      onChange,
      onPointerUpdate,
      followedParticipant,
      userToFollow,
      onScrollChange,
      toggleFollow,
      stopFollowing,
      flushUploads,
      imagesLoaded,
      presentation,
      present,
      call,
      callState,
      callMembers,
      workshop,
      ownWorkshop,
      workshopChannel,
    }),
    [
      self,
      others,
      connectionStatus,
      shutOut,
      canEdit,
      lostSession,
      unsaved,
      hasUnsaved,
      saving,
      flushScene,
      onChange,
      onPointerUpdate,
      followedParticipant,
      userToFollow,
      onScrollChange,
      toggleFollow,
      stopFollowing,
      flushUploads,
      imagesLoaded,
      presentation,
      present,
      call,
      callState,
      callMembers,
      workshop,
      ownWorkshop,
      workshopChannel,
    ],
  )
}
