// @vitest-environment node
import { eq } from "drizzle-orm"
import { beforeAll, expect, test } from "vitest"
import type { Db } from "@/db"
import { demoAdmin } from "@/db/demo-content"
import { createPreviewDb } from "@/db/preview"
import { drawings, spaceMembers, spaces, users } from "@/db/schema"
import { loadRoomScene, saveRoomScene } from "@/features/collab/scene-store"
import { insertDrawing } from "@/features/drawings/create"
import { copyDrawing } from "@/features/drawings/duplicate"
import { writeDrawingScene } from "@/features/drawings/scene-write"
import { updateDrawingFields } from "@/features/drawings/update"
import { restoreDrawingUnit } from "@/features/trash/restore"
import { trashDrawingUnit } from "@/features/trash/trash"
import { drawingLink } from "./link"
import { drawingsLinkingTo } from "./store"

const member = "member-links"
const outsider = "member-outside"
const TEST_TIMEOUT = 30_000

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values(
    [member, outsider].map((id) => ({
      id,
      name: id,
      email: `${id}@example.com`,
    })),
  )
  await db.insert(spaces).values({ id: "acme", name: "Acme", icon: "users" })
  await db.insert(spaceMembers).values({ spaceId: "acme", userId: member })
}, TEST_TIMEOUT)

const linkTo = (id: string, extra: Record<string, unknown> = {}) => ({
  id: `to-${id}`,
  type: "rectangle",
  version: 1,
  versionNonce: 1,
  link: drawingLink(id),
  ...extra,
})
const make = async (
  name: string,
  space: string,
  elements: Record<string, unknown>[] = [],
  userId: string = demoAdmin.id,
) =>
  (await insertDrawing(db, userId, { name, folderId: null, space, elements }))
    .id
const linking = async (userId: string, id: string) =>
  (await drawingsLinkingTo(db, userId, id)).map(({ name }) => name)

test(
  "only drawings the member can see are named",
  async () => {
    const target = await make("Target", "acme")
    await make("Shared", "acme", [linkTo(target)])
    await make("Admin's own", "private", [linkTo(target)])
    await make("Member's own", "private", [linkTo(target)], member)

    expect(await linking(member, target)).toEqual(["Member's own", "Shared"])
    expect(await linking(demoAdmin.id, target)).toEqual([
      "Admin's own",
      "Shared",
    ])
    // Not a hint either, for one who can't see the target.
    await make("Outsider's", "private", [linkTo(target)], outsider)
    expect(await linking(outsider, target)).toEqual([])
    expect(await linking(outsider, "no-such-drawing")).toEqual([])
  },
  TEST_TIMEOUT,
)

test(
  "links survive a rename and a move, and pause while the drawing is in the trash",
  async () => {
    const target = await make("Before", "acme")
    const source = await make("Source", "acme", [linkTo(target)])
    await updateDrawingFields(db, demoAdmin.id, target, { name: "After" })
    await updateDrawingFields(db, demoAdmin.id, source, { name: "Renamed" })
    expect(await linking(member, target)).toEqual(["Renamed"])
    await db
      .update(drawings)
      .set({ space: "team" })
      .where(eq(drawings.id, target))
    expect(await linking(demoAdmin.id, target)).toEqual(["Renamed"])

    await trashDrawingUnit(db, demoAdmin.id, source)
    expect(await linking(demoAdmin.id, target)).toEqual([])
    await restoreDrawingUnit(db, demoAdmin.id, source)
    expect(await linking(demoAdmin.id, target)).toEqual(["Renamed"])
  },
  TEST_TIMEOUT,
)

test(
  "both scene writers, and a copy, keep the links up to date",
  async () => {
    const target = await make("Target", "private")
    const solo = await make("Solo", "private")
    const save = (elements: Record<string, unknown>[]) =>
      writeDrawingScene(
        db,
        demoAdmin.id,
        { id: solo, data: JSON.stringify({ elements }), files: [] },
        1024,
      )
    await save([linkTo(target)])
    expect(await linking(demoAdmin.id, target)).toEqual(["Solo"])
    await copyDrawing(db, demoAdmin.id, solo, null)
    expect(await linking(demoAdmin.id, target)).toEqual(["Solo", "Solo (copy)"])
    await save([linkTo(target, { isDeleted: true })])
    expect(await linking(demoAdmin.id, target)).toEqual(["Solo (copy)"])

    const live = await make("Live", "team")
    const { saveState } = await loadRoomScene(db, live)
    await saveRoomScene(db, live, [linkTo(target), linkTo(live)], saveState)
    expect(await linking(demoAdmin.id, target)).toEqual(["Live", "Solo (copy)"])
    // A link to itself is not from another drawing.
    expect(await linking(demoAdmin.id, live)).toEqual([])
    // The Room's scene, when it is newer than the stored one.
    await copyDrawing(db, demoAdmin.id, live, [])
    expect(await linking(demoAdmin.id, target)).toEqual(["Live", "Solo (copy)"])
  },
  TEST_TIMEOUT,
)
