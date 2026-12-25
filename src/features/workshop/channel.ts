// This tab's half of the Room's workshop, without React. The Room decides;
// this shows what it says, and holds on to the notes it doesn't have yet.

import type { ClientMessage } from "@/features/collab/protocol"
import {
  MAX_NOTE_LENGTH,
  type OwnWorkshop,
  type WorkshopAction,
  type WorkshopNote,
  type WorkshopView,
} from "./protocol"

/** The workshop as this tab shows it. */
export type LiveWorkshop = WorkshopView & {
  /** By this device's clock, which the Room's may differ from. */
  timerEndsAt: number | null
}

export type OwnNote = WorkshopNote & {
  /** False until the Room has it as it is here. */
  isSent: boolean
}

export type WorkshopState = {
  workshop: LiveWorkshop | null
  ownWorkshop: { notes: OwnNote[]; votes: Record<string, number> }
}

export const NO_WORKSHOP: WorkshopState = {
  workshop: null,
  ownWorkshop: { notes: [], votes: {} },
}

export type WorkshopChannel = ReturnType<typeof createWorkshopChannel>

export function createWorkshopChannel(options: {
  send: (message: ClientMessage) => boolean
  onChange: (state: WorkshopState) => void
  /** These notes will not reach the Room: the workshop is over, or it is full. */
  onLost: (texts: string[]) => void
}) {
  let workshop: LiveWorkshop | null = null
  /** This person's part, as the Room last told it. */
  let known: OwnWorkshop = { notes: [], votes: {} }
  /** Changes the Room hasn't confirmed: note id → its text, or "" to remove it. */
  const unsent = new Map<string, string>()
  /**
   * Whether the Room told this connection of its workshop yet. Until then what
   * is here stays, as the Room may still be loading, or restarting.
   */
  let isJoined = false

  const send = (action: WorkshopAction) =>
    options.send({ type: "WORKSHOP", payload: action })

  const tell = () => {
    const ids = new Set(known.notes.map(({ id }) => id))
    const notes = [
      ...known.notes,
      ...[...unsent.keys()]
        .filter((id) => !ids.has(id))
        .map((id) => ({ id, text: "" })),
    ].map(({ id, text }) => ({
      id,
      text: unsent.get(id) ?? text,
      isSent: !unsent.has(id),
    }))
    options.onChange({
      workshop,
      ownWorkshop: {
        notes: notes.filter(({ text }) => text !== ""),
        votes: known.votes,
      },
    })
  }

  const show = (view: WorkshopView) => {
    workshop = {
      ...view,
      timerEndsAt: view.timerMs === null ? null : Date.now() + view.timerMs,
    }
  }

  /** The workshop these notes were for is over. */
  const forget = () => {
    const lost = [...unsent.values()].filter((text) => text !== "")
    workshop = null
    known = { notes: [], votes: {} }
    unsent.clear()
    if (lost.length > 0) options.onLost(lost)
  }

  const learn = (own: OwnWorkshop) => {
    known = own
    for (const [id, text] of unsent) {
      const inRoom = own.notes.find((note) => note.id === id)?.text ?? ""
      if (inRoom === text) unsent.delete(id)
    }
  }

  return {
    /** With the scene, on each connection. */
    joined(view: WorkshopView | null, own: OwnWorkshop) {
      isJoined = true
      if (!view || view.id !== workshop?.id) forget()
      if (view) {
        // What the Room had and has no more went down with the server, seconds
        // before it was stored. Notes that were revealed meanwhile are refused.
        // shortcut: a note removed in another tab while this one was away comes
        // back. Have the Room remember removed ids if that ever bothers someone.
        for (const { id, text } of known.notes)
          if (!own.notes.some((note) => note.id === id) && !unsent.has(id))
            unsent.set(id, text)
        show(view)
        learn(own)
        for (const [id, text] of unsent) send({ do: "note", id, text })
      }
      tell()
    },
    /** With each roster. */
    receiveView(view: WorkshopView | null) {
      if (!isJoined) return
      if (view?.id !== workshop?.id) forget()
      if (view) show(view)
      tell()
    },
    /**
     * Returns the text of a note the Room refused. It is not told as lost: the
     * caller knows whether it was refused for being on the canvas already.
     */
    receiveOwn(own: OwnWorkshop): string | undefined {
      const refused = own.refused && unsent.get(own.refused)
      if (own.refused) unsent.delete(own.refused)
      learn(own)
      tell()
      return refused
    },
    disconnected() {
      isJoined = false
    },
    /** The drawing was closed. */
    reset() {
      isJoined = false
      workshop = null
      known = { notes: [], votes: {} }
      unsent.clear()
      tell()
    },
    /** Whether a note only exists in this tab. */
    hasUnsent: () => [...unsent.values()].some((text) => text !== ""),
    /** False when it can't be sent now. A note is kept, and sent later. */
    act(action: WorkshopAction): boolean {
      if (action.do !== "note") return send(action)
      if (!workshop) return false
      const text = [...action.text.trim()].slice(0, MAX_NOTE_LENGTH).join("")
      unsent.set(action.id, text)
      tell()
      send({ ...action, text })
      return true
    },
  }
}
