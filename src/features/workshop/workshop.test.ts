import { expect, test } from "vitest"
import {
  MAX_NOTE_LENGTH,
  MAX_NOTES_EACH,
  parseWorkshopAction,
  type WorkshopAction,
} from "./protocol"
import {
  type Actor,
  applyWorkshopAction,
  notesToReveal,
  ownPartOf,
  viewOf,
  type Workshop,
} from "./workshop"

const lead: Actor = { userId: "ada", canEdit: true, key: "user:ada" }
const mate: Actor = { userId: "ben", canEdit: true, key: "user:ben" }
const viewer: Actor = { userId: "cat", canEdit: false, key: "user:cat" }
const guest: Actor = { userId: null, canEdit: true, key: "guest:1" }
const watcher: Actor = { userId: null, canEdit: false, key: "guest:2" }

const scene = {
  now: 1_000,
  has: (id: string) => ["a", "b", "c"].includes(id),
  knows: (id: string) => ["a", "b", "c"].includes(id),
  newId: () => "workshop-1",
  isLed: true,
}
const noteId = (n: number) => `note-${String(n).padStart(16, "0")}`

/** Runs actions one after the other on a new workshop of Ada's. */
const run = (...steps: [Actor, WorkshopAction][]) =>
  steps.reduce<Workshop | null>(
    (state, [actor, action]) =>
      applyWorkshopAction(state, action, actor, scene),
    applyWorkshopAction(null, { do: "start" }, lead, scene),
  ) as Workshop

test("only a member who can edit starts a workshop, and leads it", () => {
  for (const actor of [viewer, guest, watcher])
    expect(applyWorkshopAction(null, { do: "start" }, actor, scene)).toBeNull()
  expect(run().facilitatorId).toBe("ada")
  // One at a time.
  expect(run([mate, { do: "start" }]).facilitatorId).toBe("ada")
})

test("the facilitator's actions are refused to everyone else", () => {
  const before = run([mate, { do: "note", id: noteId(1), text: "x" }])
  for (const action of [
    { do: "end" },
    { do: "timer", ms: 1 },
    { do: "voting", votesEach: 3 },
  ] satisfies WorkshopAction[]) {
    expect(applyWorkshopAction(before, action, mate, scene)).toBe(before)
    // Nor to a facilitator who can no longer edit.
    const demoted = { ...lead, canEdit: false }
    expect(applyWorkshopAction(before, action, demoted, scene)).toBe(before)
    expect(applyWorkshopAction(before, action, lead, scene)).not.toBe(before)
  }
})

test("a note leaves the workshop only once its element is in the scene", () => {
  const before = run([mate, { do: "note", id: noteId(1), text: "x" }])
  const placed: WorkshopAction = { do: "placed", ids: [noteId(1)] }
  expect(applyWorkshopAction(before, placed, lead, scene)?.notes).toHaveLength(
    1,
  )
  const there = { ...scene, knows: () => true }
  expect(applyWorkshopAction(before, placed, lead, there)?.notes).toEqual([])
  expect(applyWorkshopAction(before, placed, mate, there)).toBe(before)
})

test("another editor takes over only when the facilitator is away", () => {
  const before = run()
  const lead_ = { do: "lead" } as const
  expect(applyWorkshopAction(before, lead_, mate, scene)).toBe(before)
  const away = { ...scene, isLed: false }
  expect(applyWorkshopAction(before, lead_, guest, away)).toBe(before)
  expect(applyWorkshopAction(before, lead_, viewer, away)).toBe(before)
  expect(applyWorkshopAction(before, lead_, mate, away)?.facilitatorId).toBe(
    "ben",
  )
})

test("a note is its author's alone; the others get a count", () => {
  const state = run(
    [mate, { do: "note", id: noteId(2), text: "slow builds" }],
    [guest, { do: "note", id: noteId(1), text: "good food" }],
    [viewer, { do: "note", id: noteId(3), text: "noise" }],
    [watcher, { do: "note", id: noteId(4), text: "spam" }],
  )
  const view = viewOf(state, ["c1"], scene.now)
  expect(view.noteCount).toBe(3)
  expect(JSON.stringify(view)).not.toMatch(/slow|food|noise|user:|guest:/)
  expect(ownPartOf(state, mate.key).notes).toEqual([
    { id: noteId(2), text: "slow builds" },
  ])
  expect(ownPartOf(state, lead.key).notes).toEqual([])
  // Revealed without authors, and not in the order they were written.
  expect(notesToReveal(state)).toEqual([
    { id: noteId(1), text: "good food" },
    { id: noteId(2), text: "slow builds" },
    { id: noteId(3), text: "noise" },
  ])
})

test("only its author changes or removes a note, and nobody replaces an element", () => {
  const state = run([mate, { do: "note", id: noteId(1), text: "mine" }])
  const edit = { do: "note", id: noteId(1), text: "theirs" } as const
  expect(applyWorkshopAction(state, edit, guest, scene)).toBe(state)
  const removed = applyWorkshopAction(state, { ...edit, text: "" }, mate, scene)
  expect(removed?.notes).toEqual([])
  // Deleted ones too: a note that was revealed, then thrown away.
  const taken = { ...scene, knows: () => true }
  const next = { do: "note", id: noteId(9), text: "x" } as const
  expect(applyWorkshopAction(state, next, mate, taken)).toBe(state)
})

test("one person can't fill the workshop", () => {
  const many = Array.from(
    { length: MAX_NOTES_EACH + 5 },
    (_, i): [Actor, WorkshopAction] => [
      guest,
      { do: "note", id: noteId(i), text: "x" },
    ],
  )
  expect(run(...many).notes).toHaveLength(MAX_NOTES_EACH)
})

test("votes stay within the limit, over every element", () => {
  const open = [lead, { do: "voting", votesEach: 3 }] as [Actor, WorkshopAction]
  const vote = (
    actor: Actor,
    elementId: string,
    count: number,
  ): [Actor, WorkshopAction] => [actor, { do: "vote", elementId, count }]
  expect(run(vote(mate, "a", 1)).ballots).toEqual({})
  const state = run(
    open,
    vote(mate, "a", 2),
    vote(mate, "b", 2),
    vote(mate, "b", 1),
    vote(guest, "a", 3),
    vote(watcher, "a", 1),
    vote(viewer, "gone", 1),
  )
  expect(viewOf(state, [], 0).votes).toEqual({ a: 5, b: 1 })
  expect(ownPartOf(state, mate.key).votes).toEqual({ a: 2, b: 1 })

  // Votes on a deleted element come back to who gave them.
  const without = { ...scene, has: (id: string) => id !== "a" }
  const moved = applyWorkshopAction(
    state,
    { do: "vote", elementId: "c", count: 2 },
    mate,
    without,
  )
  expect(ownPartOf(moved, mate.key).votes).toEqual({ b: 1, c: 2 })

  const closed = applyWorkshopAction(
    state,
    { do: "voting", votesEach: null },
    lead,
    scene,
  ) as Workshop
  expect(viewOf(closed, [], 0).votes).toEqual({ a: 5, b: 1 })
  const again = applyWorkshopAction(
    closed,
    { do: "voting", votesEach: 1 },
    lead,
    scene,
  ) as Workshop
  expect(viewOf(again, [], 0).votes).toEqual({})
})

test("the timer counts down by the Room's clock and stops at zero", () => {
  const state = run([lead, { do: "timer", ms: 5_000 }])
  expect(viewOf(state, [], 3_000).timerMs).toBe(3_000)
  expect(viewOf(state, [], 60_000).timerMs).toBe(0)
  expect(viewOf(run(), [], 0).timerMs).toBeNull()
})

test("garbage from a tab is no action", () => {
  for (const bad of [
    null,
    {},
    { do: "note", id: "short", text: "x" },
    { do: "note", id: noteId(1), text: 7 },
    { do: "note", id: noteId(1), text: "x".repeat(MAX_NOTE_LENGTH + 1) },
    { do: "vote", elementId: "a", count: -1 },
    { do: "vote", elementId: "a", count: 1.5 },
    { do: "vote", elementId: "a b", count: 1 },
    { do: "voting", votesEach: 0 },
    { do: "timer", ms: -1 },
    { do: "timer", ms: Number.MAX_SAFE_INTEGER },
    { do: "placed", ids: ["x"] },
  ])
    expect(parseWorkshopAction(bad), JSON.stringify(bad)).toBeNull()
  expect(
    parseWorkshopAction({ do: "note", id: noteId(1), text: "  hi \n" }),
  ).toEqual({ do: "note", id: noteId(1), text: "hi" })
})
