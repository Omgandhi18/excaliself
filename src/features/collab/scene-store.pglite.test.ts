// @vitest-environment node
import { eq } from "drizzle-orm"
import { expect, test } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import { createPreviewDb } from "@/db/preview"
import { drawings, workshops } from "@/db/schema"
import { loadRoomScene, saveRoomScene } from "./scene-store"

// Postgres text refuses U+0000, so one in a guest's text failed every flush.
test("saveRoomScene stores a text element that holds U+0000", async () => {
  const db = await createPreviewDb()
  const [drawing] = await db.select({ id: drawings.id }).from(drawings).limit(1)

  const { saveState } = await loadRoomScene(db, drawing.id)
  await saveRoomScene(
    db,
    drawing.id,
    [
      {
        id: "t1",
        type: "text",
        version: 1,
        versionNonce: 1,
        text: "hi",
        originalText: "hi\u0000 there",
      },
    ],
    saveState,
  )

  const [saved] = await db
    .select({ data: drawings.data, searchText: drawings.searchText })
    .from(drawings)
    .where(eq(drawings.id, drawing.id))
  expect(saved.searchText).toBe("hi there")
  expect(
    JSON.parse(saved.data).elements.find((e: { id: string }) => e.id === "t1")
      .originalText,
  ).toBe("hi\u0000 there")
}, 30_000)

// Once sharing stops, the owner's autosave can write before the retry does.
test("a retry keeps what was saved since the write that failed", async () => {
  const db = await createPreviewDb()
  const [drawing] = await db.select({ id: drawings.id }).from(drawings).limit(1)
  const element = (id: string, version: number) => ({
    id,
    version,
    versionNonce: 1,
  })
  const { saveState } = await loadRoomScene(db, drawing.id)
  const fromRoom = [element("moved", 2), element("unsaved", 1)]
  const down = {
    transaction: () => Promise.reject(new Error("down")),
  } as unknown as typeof db
  await expect(
    saveRoomScene(down, drawing.id, fromRoom, saveState),
  ).rejects.toThrow("down")

  await db
    .update(drawings)
    .set({
      data: JSON.stringify({
        appState: { viewBackgroundColor: "#123456" },
        elements: [element("moved", 5)],
      }),
    })
    .where(eq(drawings.id, drawing.id))
  await saveRoomScene(db, drawing.id, fromRoom, saveState)

  const stored = await loadRoomScene(db, drawing.id)
  expect(stored.saveState.envelope).toEqual({
    appState: { viewBackgroundColor: "#123456" },
  })
  expect(stored.elements).toEqual([element("moved", 5), element("unsaved", 1)])
}, 30_000)

test("a workshop is stored apart from the drawing, and goes with it", async () => {
  const db = await createPreviewDb()
  const id = "workshop-drawing"
  await db.insert(drawings).values({
    id,
    name: "Retro",
    space: "team",
    createdBy: demoAdmin.id,
  })
  const workshop = {
    id: "workshop-1",
    facilitatorId: demoAdmin.id,
    timerEndsAt: null,
    notes: [{ id: "note-0000000000000001", author: "x", text: "secret idea" }],
    votesEach: null,
    ballots: {},
  }
  const { saveState } = await loadRoomScene(db, id)
  await saveRoomScene(db, id, [], { ...saveState, workshop })
  const [row] = await db.select().from(drawings).where(eq(drawings.id, id))
  expect(JSON.stringify(row)).not.toContain("secret idea")

  const loaded = (await loadRoomScene(db, id)).saveState
  expect(loaded.workshop).toEqual(workshop)
  await saveRoomScene(db, id, [], { ...loaded, workshop: null })
  expect((await loadRoomScene(db, id)).saveState.workshop).toBeUndefined()

  // A Room that outlives its drawing has nothing to write to, and no error.
  await db.delete(drawings).where(eq(drawings.id, id))
  await saveRoomScene(db, id, [], { ...saveState, workshop })
  expect(await db.select().from(workshops)).toEqual([])
}, 30_000)

test("a workshop stored before it had an id gets one, so it can still be ended", async () => {
  const db = await createPreviewDb()
  const id = "older-workshop-drawing"
  await db.insert(drawings).values({
    id,
    name: "Older",
    space: "team",
    createdBy: demoAdmin.id,
  })
  await db.insert(workshops).values({
    drawingId: id,
    data: JSON.stringify({ facilitatorId: demoAdmin.id, notes: [] }),
  })
  const { workshop } = (await loadRoomScene(db, id)).saveState
  expect(workshop).toMatchObject({ id, facilitatorId: demoAdmin.id })
}, 30_000)

test("a revealed note stays in the stored workshop until the scene has it", async () => {
  const db = await createPreviewDb()
  const [{ id }] = await db.select({ id: drawings.id }).from(drawings).limit(1)
  const workshop = {
    id: "workshop-1",
    facilitatorId: demoAdmin.id,
    timerEndsAt: null,
    notes: [{ id: "note-0000000000000001", author: "x", text: "Idea" }],
    votesEach: null,
    ballots: {},
  }
  const { saveState } = await loadRoomScene(db, id)
  await saveRoomScene(db, id, [], { ...saveState, workshop })

  // Revealed. The database goes away in the middle of the save.
  const loaded = (await loadRoomScene(db, id)).saveState
  const failing = new Proxy(db, {
    get: (target, key) =>
      key === "transaction" || key === "update"
        ? () => {
            throw new Error("down")
          }
        : Reflect.get(target, key),
  })
  await expect(
    saveRoomScene(failing, id, [], {
      ...loaded,
      workshop: { ...workshop, notes: [] },
    }),
  ).rejects.toThrow("down")
  const after = (await loadRoomScene(db, id)).saveState.workshop
  expect(after?.notes).toHaveLength(1)
}, 30_000)
