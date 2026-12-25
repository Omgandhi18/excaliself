// A workshop on the Room socket: what a tab asks for, and what it is told.
// Hand-written guards, like the Room's own (features/collab/protocol.ts).

/** In code points. More than a sticky note holds. */
export const MAX_NOTE_LENGTH = 300
/** For each person. */
export const MAX_NOTES_EACH = 50
export const MAX_VOTES_EACH = 20
export const MAX_TIMER_MS = 3 * 60 * 60_000

const ID = /^[\w-]{1,128}$/
/** A note's id becomes its element's, so it has to be one nobody else picks. */
const NOTE_ID = /^[\w-]{16,40}$/
const GUEST_KEY = /^[\w-]{16,64}$/

export type WorkshopAction =
  | { do: "start" }
  | { do: "end" }
  /** Takes over from a facilitator who left. */
  | { do: "lead" }
  /** How long from now; null stops it. */
  | { do: "timer"; ms: number | null }
  /** Writes or changes one of this person's notes. An empty text removes it. */
  | { do: "note"; id: string; text: string }
  /** Asks for every note, to put them on the canvas. */
  | { do: "reveal" }
  /** These are in the scene now. */
  | { do: "placed"; ids: string[] }
  /** Opens a vote with this many votes each; null closes it. */
  | { do: "voting"; votesEach: number | null }
  /** How many of this person's votes are on the element now. */
  | { do: "vote"; elementId: string; count: number }

/** What everyone in the Room sees. Of the hidden notes, only how many. */
export type WorkshopView = {
  /** Tells one workshop in a drawing from the next. */
  id: string
  /** The facilitator's connections. Empty while they are away. */
  facilitators: string[]
  /** Until the timer ends, when the frame was sent; null without a timer. */
  timerMs: number | null
  noteCount: number
  /** Null while no vote is open. */
  votesEach: number | null
  /** By element, from the open vote or the last one. */
  votes: Record<string, number>
}

export type WorkshopNote = { id: string; text: string }

/** What only this person sees. */
export type OwnWorkshop = {
  notes: WorkshopNote[]
  votes: Record<string, number>
  /** A note that was just sent and not taken. */
  refused?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isCount = (value: unknown, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max

const idOrNull = (value: unknown, pattern: RegExp) =>
  typeof value === "string" && pattern.test(value) ? value : null

/** The secret a guest's browser keeps, so a reconnect finds their notes again. */
export const parseGuestKey = (value: unknown) => idOrNull(value, GUEST_KEY)

export function parseWorkshopAction(value: unknown): WorkshopAction | null {
  if (!isRecord(value)) return null
  switch (value.do) {
    case "start":
    case "end":
    case "lead":
    case "reveal":
      return { do: value.do }
    case "timer":
      return value.ms === null || isCount(value.ms, MAX_TIMER_MS)
        ? { do: "timer", ms: value.ms }
        : null
    case "note": {
      const id = idOrNull(value.id, NOTE_ID)
      if (!id || typeof value.text !== "string") return null
      const text = value.text.trim()
      return [...text].length > MAX_NOTE_LENGTH
        ? null
        : { do: "note", id, text }
    }
    case "placed":
      return Array.isArray(value.ids) &&
        value.ids.every((id) => idOrNull(id, NOTE_ID))
        ? { do: "placed", ids: value.ids }
        : null
    case "voting":
      return value.votesEach === null ||
        (isCount(value.votesEach, MAX_VOTES_EACH) && value.votesEach > 0)
        ? { do: "voting", votesEach: value.votesEach }
        : null
    case "vote": {
      const elementId = idOrNull(value.elementId, ID)
      return elementId && isCount(value.count, MAX_VOTES_EACH)
        ? { do: "vote", elementId, count: value.count }
        : null
    }
    default:
      return null
  }
}

function parseVotes(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, number] => typeof entry[1] === "number",
    ),
  )
}

export function parseNotes(value: unknown): WorkshopNote[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((note) =>
    isRecord(note) &&
    typeof note.id === "string" &&
    typeof note.text === "string"
      ? [{ id: note.id, text: note.text }]
      : [],
  )
}

export function parseWorkshopView(value: unknown): WorkshopView | null {
  if (!isRecord(value)) return null
  const { id, facilitators, timerMs, noteCount, votesEach, votes } = value
  if (typeof id !== "string") return null
  return {
    id,
    facilitators: Array.isArray(facilitators)
      ? facilitators.filter((id) => typeof id === "string")
      : [],
    timerMs: typeof timerMs === "number" ? timerMs : null,
    noteCount: typeof noteCount === "number" ? noteCount : 0,
    votesEach: typeof votesEach === "number" ? votesEach : null,
    votes: parseVotes(votes),
  }
}

export function parseOwnWorkshop(value: unknown): OwnWorkshop {
  const { notes, votes, refused } = isRecord(value) ? value : {}
  return {
    notes: parseNotes(notes),
    votes: parseVotes(votes),
    ...(typeof refused === "string" && { refused }),
  }
}
