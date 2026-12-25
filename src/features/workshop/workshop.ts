// The rules of a workshop, on the server. Its hidden notes live here and not
// in the scene (ADR 0006): whatever reads or copies a scene can't leak them.

import type {
  OwnWorkshop,
  WorkshopAction,
  WorkshopNote,
  WorkshopView,
} from "./protocol"
import { MAX_NOTES_EACH } from "./protocol"

/** For the whole Room, so a script with many keys can't fill the server. */
const MAX_NOTES = 1_000
const MAX_VOTERS = 500

/** Everything about a running workshop. Kept as JSON next to the drawing. */
export type Workshop = {
  id: string
  /** The member who leads it. */
  facilitatorId: string
  /** Epoch ms. In the past once time is up. */
  timerEndsAt: number | null
  notes: (WorkshopNote & { author: string })[]
  votesEach: number | null
  /** By person, then by element. */
  ballots: Record<string, Record<string, number>>
}

/** Who acts: a seat of the Room. */
export type Actor = {
  /** Null for a guest. */
  userId: string | null
  canEdit: boolean
  /**
   * The same for every tab and every reconnect of one person. Never sent out.
   * Null for a guest whose browser sent none.
   */
  key: string | null
}

/** What the rules need to know about the Room. */
export type Scene = {
  now: number
  /** Whether a live element has this id. */
  has: (elementId: string) => boolean
  /** Whether an element ever had it: deleted ones count. */
  knows: (elementId: string) => boolean
  /** For a new workshop. */
  newId: () => string
  /** Whether the facilitator is here and can still edit. */
  isLed: boolean
}

/**
 * Who takes part: members, and guests on a link that lets them edit. A
 * view-only link can be public, so its guests only watch. Null for those, and
 * for a guest nobody could tell from the next one.
 */
const participantOf = ({ userId, canEdit, key }: Actor) =>
  userId !== null || canEdit ? key : null

export const isFacilitator = (workshop: Workshop, actor: Actor) =>
  actor.canEdit && actor.userId === workshop.facilitatorId

/**
 * The workshop after an action; null when there is none. The same object when
 * the action changes nothing or isn't this person's to take.
 */
export function applyWorkshopAction(
  workshop: Workshop | null,
  action: WorkshopAction,
  actor: Actor,
  scene: Scene,
): Workshop | null {
  if (!workshop) {
    if (action.do !== "start" || !actor.canEdit || actor.userId === null)
      return null
    return {
      id: scene.newId(),
      facilitatorId: actor.userId,
      timerEndsAt: null,
      notes: [],
      votesEach: null,
      ballots: {},
    }
  }
  switch (action.do) {
    case "start":
    case "reveal":
      return workshop
    case "lead":
      return actor.canEdit && actor.userId !== null && !scene.isLed
        ? { ...workshop, facilitatorId: actor.userId }
        : workshop
    case "note": {
      const author = participantOf(actor)
      return author ? putNote(workshop, action, author, scene) : workshop
    }
    case "vote": {
      const voter = participantOf(actor)
      return voter ? putVote(workshop, action, voter, scene) : workshop
    }
  }
  // The rest is the facilitator's.
  if (!isFacilitator(workshop, actor)) return workshop
  switch (action.do) {
    case "end":
      return null
    case "timer":
      return {
        ...workshop,
        timerEndsAt: action.ms === null ? null : scene.now + action.ms,
      }
    case "placed": {
      // Only what is in the scene, whatever the tab says (ADR 0006).
      const placed = new Set(action.ids.filter(scene.knows))
      return {
        ...workshop,
        notes: workshop.notes.filter(({ id }) => !placed.has(id)),
      }
    }
    case "voting":
      return {
        ...workshop,
        votesEach: action.votesEach,
        // A new vote starts from nothing; a closed one keeps its result.
        ballots: action.votesEach === null ? workshop.ballots : {},
      }
    default:
      return action satisfies never
  }
}

function putNote(
  workshop: Workshop,
  { id, text }: { id: string; text: string },
  author: string,
  scene: Scene,
): Workshop {
  const { notes } = workshop
  const existing = notes.find((note) => note.id === id)
  if (existing) {
    if (existing.author !== author || existing.text === text) return workshop
    return {
      ...workshop,
      notes: text
        ? notes.map((note) => (note === existing ? { ...note, text } : note))
        : notes.filter((note) => note !== existing),
    }
  }
  const own = notes.filter((note) => note.author === author)
  if (
    !text ||
    own.length >= MAX_NOTES_EACH ||
    notes.length >= MAX_NOTES ||
    // Revealed already, and sent again by a tab that was away. Or made up, to
    // replace that element.
    scene.knows(id)
  )
    return workshop
  return { ...workshop, notes: [...notes, { id, text, author }] }
}

function putVote(
  workshop: Workshop,
  { elementId, count }: { elementId: string; count: number },
  voter: string,
  scene: Scene,
): Workshop {
  const { votesEach, ballots } = workshop
  if (votesEach === null || !scene.has(elementId)) return workshop
  const ballot = ballots[voter] ?? {}
  if (!ballots[voter] && Object.keys(ballots).length >= MAX_VOTERS)
    return workshop
  // Votes on something that was deleted come back.
  const others = Object.entries(ballot).filter(
    ([id]) => id !== elementId && scene.has(id),
  )
  const used = others.reduce((sum, [, votes]) => sum + votes, 0)
  if (used + count > votesEach) return workshop
  return {
    ...workshop,
    ballots: {
      ...ballots,
      [voter]: Object.fromEntries(
        count > 0 ? [...others, [elementId, count]] : others,
      ),
    },
  }
}

/** For everyone. Says nothing about who wrote or voted what. */
export function viewOf(
  workshop: Workshop,
  facilitators: string[],
  now: number,
): WorkshopView {
  const votes: Record<string, number> = {}
  for (const ballot of Object.values(workshop.ballots))
    for (const [id, count] of Object.entries(ballot))
      votes[id] = (votes[id] ?? 0) + count
  return {
    id: workshop.id,
    facilitators,
    timerMs:
      workshop.timerEndsAt === null
        ? null
        : Math.max(0, workshop.timerEndsAt - now),
    noteCount: workshop.notes.length,
    votesEach: workshop.votesEach,
    votes,
  }
}

/** One person's own notes and votes. */
export const ownPartOf = (
  workshop: Workshop | null,
  key: string | null,
): OwnWorkshop => ({
  notes: (workshop?.notes ?? [])
    .filter(({ author }) => author === key)
    .map(({ id, text }) => ({ id, text })),
  votes: (key !== null && workshop?.ballots[key]) || {},
})

/** Every note, for the facilitator to reveal. In the order of their random ids, so it doesn't say who wrote them. */
export const notesToReveal = (workshop: Workshop): WorkshopNote[] =>
  workshop.notes
    .map(({ id, text }) => ({ id, text }))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
