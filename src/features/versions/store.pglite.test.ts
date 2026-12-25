// @vitest-environment node
import { randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"
import { beforeAll, expect, test } from "vitest"
import type { Db } from "@/db"
import { demoAdmin } from "@/db/demo-content"
import { createPreviewDb } from "@/db/preview"
import { insertPreviewUser } from "@/db/preview-seed"
import {
  drawingFiles,
  drawings,
  drawingVersionFiles,
  drawingVersions,
  spaceMembers,
  TEAM_SPACE,
} from "@/db/schema"
import { storedImageBytes } from "@/features/collab/room-file-store"
import { loadRoomScene, saveRoomScene } from "@/features/collab/scene-store"
import { insertDrawing } from "@/features/drawings/create"
import { writeDrawingScene } from "@/features/drawings/scene-write"
import { MAX_VERSIONS } from "./limits"
import {
  listVersions,
  prepareRestore,
  readVersion,
  restoreVersionAsCopy,
} from "./store"

const MINUTE = 60 * 1000
const MAX_IMAGE_BYTES = 1024
const rect = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: "rectangle",
  version: 1,
  versionNonce: 1,
  ...extra,
})
const image = (fileId: string) => ({ ...rect(fileId), type: "image", fileId })

// One database for the file; each test has a drawing of its own.
let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
}, 30_000)

/** A drawing made a day ago and last edited `editedAgo` ago. */
async function drawingWith(
  elements: Record<string, unknown>[],
  editedAgo: number,
  space = "private",
) {
  const { id } = await insertDrawing(db, demoAdmin.id, {
    name: "Plan",
    folderId: null,
    space,
    elements: elements as never,
  })
  await lastEdited(id, editedAgo)
  return id
}

const lastEdited = (id: string, editedAgo: number) =>
  db
    .update(drawings)
    .set({
      updatedAt: new Date(Date.now() - editedAgo),
      createdAt: new Date(Date.now() - 24 * 60 * MINUTE),
    })
    .where(eq(drawings.id, id))

const save = (id: string, elements: Record<string, unknown>[]) =>
  writeDrawingScene(
    db,
    demoAdmin.id,
    { id, data: JSON.stringify({ elements, appState: {} }), files: [] },
    MAX_IMAGE_BYTES,
  )

const versionScenes = async (id: string) =>
  (
    await db
      .select({ data: drawingVersions.data })
      .from(drawingVersions)
      .where(eq(drawingVersions.drawingId, id))
      .orderBy(drawingVersions.createdAt)
  ).map((row) =>
    JSON.parse(row.data).elements.map((el: { id: string }) => el.id),
  )

const storeImage = (drawingId: string, fileId: string) =>
  db.insert(drawingFiles).values({
    id: randomUUID(),
    drawingId,
    fileId,
    mimeType: "image/png",
    bytes: Buffer.from("png-bytes"),
    createdAt: new Date(Date.now() - 2 * 60 * MINUTE),
  })

test("a new editing session keeps the scene from before it, once", async () => {
  const id = await drawingWith(
    [rect("a"), rect("gone", { isDeleted: true })],
    11 * MINUTE,
  )

  await save(id, [rect("a"), rect("b")])
  await save(id, [rect("a"), rect("b"), rect("c")])

  // Deleted elements are not part of a version.
  expect(await versionScenes(id)).toEqual([["a"]])
  // Listed at the time that scene was saved, not when the version was taken.
  const [version] = await listVersions(db, demoAdmin.id, id)
  expect(Date.now() - version.savedAt.getTime()).toBeGreaterThan(10 * MINUTE)
})

test("a long session gets a checkpoint; unchanged and empty scenes get none", async () => {
  // Edited a minute ago, but no version for over 30 minutes.
  const id = await drawingWith([rect("a")], MINUTE)
  await save(id, [rect("a")])
  expect(await versionScenes(id)).toEqual([["a"]])

  // The scene before this session is the one the last version holds.
  await lastEdited(id, 11 * MINUTE)
  await save(id, [rect("a"), rect("b")])
  expect(await versionScenes(id)).toHaveLength(1)

  const blank = await drawingWith([], 11 * MINUTE)
  await save(blank, [rect("a")])
  expect(await versionScenes(blank)).toEqual([])
})

test("a Room keeps a version on its first save after a break, then none", async () => {
  const id = await drawingWith([rect("a")], 11 * MINUTE, TEAM_SPACE)
  const { saveState } = await loadRoomScene(db, id)
  await saveRoomScene(db, id, [rect("a"), rect("b")], saveState)
  await saveRoomScene(db, id, [rect("a"), rect("c")], saveState)
  expect(await versionScenes(id)).toEqual([["a"]])

  // The Room has been open and saving for half an hour.
  if (saveState.clock)
    saveState.clock.keptAt = new Date(Date.now() - 31 * MINUTE)
  await saveRoomScene(db, id, [rect("d")], saveState)
  expect(await versionScenes(id)).toEqual([["a"], ["a", "c"]])
})

test(`only the newest ${MAX_VERSIONS} versions and their images are kept`, async () => {
  const id = await drawingWith([rect("now")], 11 * MINUTE)
  const oldest = randomUUID()
  await db.insert(drawingVersions).values(
    Array.from({ length: MAX_VERSIONS }, (_, i) => ({
      id: i === 0 ? oldest : randomUUID(),
      drawingId: id,
      data: JSON.stringify({ elements: [rect(`v${i}`)] }),
      fileIds: i === 0 ? ["old-img"] : [],
      savedAt: new Date(Date.now() - (MAX_VERSIONS - i) * 60 * MINUTE),
      createdAt: new Date(Date.now() - (MAX_VERSIONS - i) * 60 * MINUTE),
    })),
  )
  await db.insert(drawingVersionFiles).values({
    drawingId: id,
    fileId: "old-img",
    mimeType: "image/png",
    bytes: Buffer.from("png"),
  })

  await save(id, [rect("next")])

  const kept = await listVersions(db, demoAdmin.id, id)
  expect(kept).toHaveLength(MAX_VERSIONS)
  expect(kept.map((version) => version.id)).not.toContain(oldest)
  expect(
    await db
      .select()
      .from(drawingVersionFiles)
      .where(eq(drawingVersionFiles.drawingId, id)),
  ).toEqual([])
})

test("an image removed from the canvas stays restorable without using the cap", async () => {
  const id = await drawingWith([rect("a"), image("img")], 11 * MINUTE)
  await storeImage(id, "img")

  // A Room flush that no longer has the image.
  await saveRoomScene(
    db,
    id,
    [rect("a")],
    (await loadRoomScene(db, id)).saveState,
  )

  expect(await storedImageBytes(db, id)).toBe(0)
  const [version] = await listVersions(db, demoAdmin.id, id)
  // The preview gets what the canvas can't have.
  const preview = await readVersion(db, demoAdmin.id, version.id)
  expect(preview?.files.map(({ fileId }) => fileId)).toEqual(["img"])

  const copyId = await restoreVersionAsCopy(db, demoAdmin.id, version.id)

  const [copy] = await db
    .select({ name: drawings.name, data: drawings.data, space: drawings.space })
    .from(drawings)
    .where(eq(drawings.id, copyId))
  expect(copy.name).toBe("Plan (restored)")
  expect(copy.space).toBe("private")
  expect(
    JSON.parse(copy.data).elements.find(
      (el: { id: string }) => el.id === "img",
    ),
  ).toMatchObject({ status: "saved" })
  const [file] = await db
    .select({ bytes: drawingFiles.bytes })
    .from(drawingFiles)
    .where(eq(drawingFiles.drawingId, copyId))
  expect(Buffer.from(file.bytes).toString()).toBe("png-bytes")
})

test("an image removed by autosave stays restorable too", async () => {
  const id = await drawingWith([rect("a"), image("img")], 11 * MINUTE)
  await storeImage(id, "img")
  await save(id, [rect("a")])
  const [version] = await listVersions(db, demoAdmin.id, id)
  const preview = await readVersion(db, demoAdmin.id, version.id)
  expect(preview?.files).toHaveLength(1)
})

test("only members who can edit the drawing get its history", async () => {
  const mate = {
    id: "mate",
    name: "Mate",
    email: "mate@example.com",
    password: "password-of-mate",
    role: "user" as const,
  }
  await insertPreviewUser(db, mate)
  const secret = await drawingWith([rect("a")], 11 * MINUTE)
  await save(secret, [rect("b")])
  const [version] = await listVersions(db, demoAdmin.id, secret)
  expect(await listVersions(db, mate.id, secret)).toEqual([])
  expect(await readVersion(db, mate.id, version.id)).toBeNull()
  await expect(restoreVersionAsCopy(db, mate.id, version.id)).rejects.toThrow(
    "Version not found",
  )

  const shared = await drawingWith([rect("a")], 11 * MINUTE, TEAM_SPACE)
  const { saveState } = await loadRoomScene(db, shared)
  await saveRoomScene(db, shared, [rect("b")], saveState)
  expect(await listVersions(db, mate.id, shared)).toHaveLength(1)
  await db
    .update(spaceMembers)
    .set({ permission: "view" })
    .where(eq(spaceMembers.userId, mate.id))
  expect(await listVersions(db, mate.id, shared)).toEqual([])
})

test("before a restore, the drawing as it is now is kept, live edits included", async () => {
  const id = await drawingWith([rect("a"), image("img")], 11 * MINUTE)
  await storeImage(id, "img")
  await save(id, [rect("b")])
  const [version] = await listVersions(db, demoAdmin.id, id)
  expect(await storedImageBytes(db, id)).toBe(0)

  // Its Room has an edit that isn't stored yet.
  await prepareRestore(
    db,
    demoAdmin.id,
    { drawingId: id, versionId: version.id },
    [rect("b"), rect("unsaved"), rect("gone", { isDeleted: true })],
  )
  expect(await versionScenes(id)).toEqual([
    ["a", "img"],
    ["b", "unsaved"],
  ])
  // The image is the drawing's own again, for everyone who opens it.
  expect(await storedImageBytes(db, id)).toBeGreaterThan(0)
})

test("the oldest version can be restored, though keeping the current one drops it", async () => {
  const id = await drawingWith([rect("now")], MINUTE)
  const oldest = randomUUID()
  await db.insert(drawingVersions).values(
    Array.from({ length: MAX_VERSIONS }, (_, i) => ({
      id: i === 0 ? oldest : randomUUID(),
      drawingId: id,
      data: JSON.stringify({ elements: [image(`img-${i}`)] }),
      fileIds: i === 0 ? ["img-0"] : [],
      savedAt: new Date(Date.now() - (MAX_VERSIONS - i) * MINUTE),
      createdAt: new Date(Date.now() - (MAX_VERSIONS - i) * MINUTE),
    })),
  )
  await db.insert(drawingVersionFiles).values({
    drawingId: id,
    fileId: "img-0",
    mimeType: "image/png",
    bytes: Buffer.from("png"),
  })
  await prepareRestore(
    db,
    demoAdmin.id,
    { drawingId: id, versionId: oldest },
    null,
  )
  expect(await storedImageBytes(db, id)).toBe(3)
  expect(await listVersions(db, demoAdmin.id, id)).toHaveLength(MAX_VERSIONS)
})

test("a version can't be restored into another drawing, or by someone else", async () => {
  const id = await drawingWith([rect("a")], 11 * MINUTE)
  await save(id, [rect("b")])
  const [version] = await listVersions(db, demoAdmin.id, id)
  const other = await drawingWith([rect("x")], MINUTE)
  await expect(
    prepareRestore(
      db,
      demoAdmin.id,
      { drawingId: other, versionId: version.id },
      null,
    ),
  ).rejects.toThrow("Version not found")
  await expect(
    prepareRestore(
      db,
      "stranger",
      { drawingId: id, versionId: version.id },
      null,
    ),
  ).rejects.toThrow("Version not found")
})
