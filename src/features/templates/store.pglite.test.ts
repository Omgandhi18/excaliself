// @vitest-environment node
import { eq } from "drizzle-orm"
import { beforeAll, expect, test } from "vitest"
import type { Db } from "@/db"
import { demoAdmin } from "@/db/demo-content"
import { createPreviewDb } from "@/db/preview"
import {
  drawingFiles,
  drawings,
  spaceMembers,
  spaces,
  templateFiles,
  templates,
  users,
} from "@/db/schema"
import { hardDeleteUser } from "@/features/admin/delete-user"
import { templatePreviewResponse } from "@/features/drawings/preview"
import {
  deleteTemplate,
  insertFromTemplate,
  listTemplates,
  saveTemplate,
} from "./store"

const editor = "member-edit"
const viewer = "member-view"
const outsider = "member-out"
const TEST_TIMEOUT = 30_000

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values(
    [editor, viewer, outsider].map((id) => ({
      id,
      name: id,
      email: `${id}@example.com`,
    })),
  )
  await db.insert(spaces).values({ id: "acme", name: "Acme", icon: "users" })
  await db.insert(spaceMembers).values([
    { spaceId: "acme", userId: editor, permission: "edit" },
    { spaceId: "acme", userId: viewer, permission: "view" },
  ])
  await db.insert(drawings).values([
    {
      id: "retro",
      name: "Sprint 12",
      space: "acme",
      createdBy: demoAdmin.id,
      data: JSON.stringify({
        elements: [
          { id: "t", type: "text", text: "Went well" },
          { id: "gone", type: "text", text: "secret", isDeleted: true },
          { id: "i", type: "image", fileId: "used" },
        ],
        appState: { viewBackgroundColor: "#eee" },
      }),
    },
    { id: "empty", name: "Empty", space: "acme", createdBy: demoAdmin.id },
    {
      id: "own",
      name: "Own",
      space: "private",
      createdBy: editor,
      data: JSON.stringify({ elements: [{ id: "r", type: "rectangle" }] }),
    },
  ])
  await db.insert(drawingFiles).values(
    ["used", "unused"].map((fileId) => ({
      id: `row-${fileId}`,
      drawingId: "retro",
      fileId,
      mimeType: "image/png",
      bytes: Buffer.from([1, 2, 3]),
    })),
  )
}, TEST_TIMEOUT)

const save = async (userId: string, drawingId: string, name: string) => {
  expect(await saveTemplate(db, userId, { drawingId, name }, null)).toBe(true)
  const [row] = await db
    .select()
    .from(templates)
    .where(eq(templates.name, name))
  if (!row) throw new Error("not saved")
  return row
}
const names = async (userId: string) =>
  (await listTemplates(db, userId)).map(({ name }) => name)
const place = { name: "New", folderId: null, space: "private" }

test(
  "a template keeps the live scene and only the images it uses",
  async () => {
    const template = await save(editor, "retro", "Retro")
    expect(template).toMatchObject({ space: "acme", createdBy: editor })
    expect(template.data).not.toContain("secret")
    expect(template.data).toContain("#eee")
    const files = await db
      .select({ fileId: templateFiles.fileId })
      .from(templateFiles)
      .where(eq(templateFiles.templateId, template.id))
    expect(files).toEqual([{ fileId: "used" }])

    const live = [{ id: "l", type: "text", text: "live" }]
    await saveTemplate(db, editor, { drawingId: "retro", name: "Live" }, live)
    const [fromRoom] = await db
      .select()
      .from(templates)
      .where(eq(templates.name, "Live"))
    expect(JSON.parse(fromRoom?.data ?? "").elements).toEqual(live)
    await deleteTemplate(db, editor, fromRoom?.id ?? "")
  },
  TEST_TIMEOUT,
)

test(
  "a drawing made from a template is the member's own copy",
  async () => {
    const template = await save(editor, "retro", "Copy me")
    // Seeing the template is enough: the new drawing goes to Private.
    const { id } = await insertFromTemplate(db, viewer, {
      ...place,
      templateId: template.id,
    })
    await deleteTemplate(db, editor, template.id)

    const [made] = await db.select().from(drawings).where(eq(drawings.id, id))
    expect(made).toMatchObject({
      name: "New",
      data: template.data,
      searchText: "Went well",
      space: "private",
      createdBy: viewer,
    })
    const files = await db
      .select({ fileId: drawingFiles.fileId, bytes: drawingFiles.bytes })
      .from(drawingFiles)
      .where(eq(drawingFiles.drawingId, id))
    expect(files.map(({ fileId }) => fileId)).toEqual(["used"])
    expect([...(files[0]?.bytes ?? [])]).toEqual([1, 2, 3])
  },
  TEST_TIMEOUT,
)

test(
  "templates follow their space's permission",
  async () => {
    const shared = await save(editor, "retro", "Shared")
    const own = await save(editor, "own", "Mine")

    expect(await names(editor)).toEqual(expect.arrayContaining(["Shared"]))
    expect(await names(viewer)).toContain("Shared")
    expect(await names(outsider)).toEqual([])
    // Admins are in every shared space, never in someone's Private.
    expect(await names(demoAdmin.id)).toContain("Shared")
    expect(await names(demoAdmin.id)).not.toContain("Mine")

    const denied = "Template not found"
    const from = (userId: string, templateId: string) =>
      insertFromTemplate(db, userId, { ...place, templateId })
    await expect(from(outsider, shared.id)).rejects.toThrow(denied)
    await expect(from(demoAdmin.id, own.id)).rejects.toThrow(denied)
    await expect(deleteTemplate(db, viewer, shared.id)).rejects.toThrow(denied)
    await expect(deleteTemplate(db, viewer, own.id)).rejects.toThrow(denied)
    // Into a space the member can only view.
    await expect(
      insertFromTemplate(db, viewer, {
        ...place,
        space: "acme",
        templateId: shared.id,
      }),
    ).rejects.toThrow("You can only view this Space")
    for (const userId of [viewer, outsider])
      await expect(
        saveTemplate(db, userId, { drawingId: "retro", name: "x" }, null),
      ).rejects.toThrow("Drawing not found")

    const preview = (userId: string) =>
      templatePreviewResponse(
        db,
        userId,
        shared.id,
        new Request("http://localhost/preview"),
      )
    expect((await preview(viewer)).status).toBe(200)
    expect((await preview(outsider)).status).toBe(404)
  },
  TEST_TIMEOUT,
)

test(
  "an empty drawing makes no template",
  async () => {
    const input = { drawingId: "empty", name: "Nothing" }
    expect(await saveTemplate(db, editor, input, null)).toBe(false)
    expect(await names(editor)).not.toContain("Nothing")
  },
  TEST_TIMEOUT,
)

test(
  "deleting a member takes their Private templates and leaves shared ones",
  async () => {
    const left = await save(editor, "retro", "Left behind")
    await save(editor, "own", "Goes too")
    await hardDeleteUser(db, editor)

    const rows = await db
      .select({
        id: templates.id,
        name: templates.name,
        by: templates.createdBy,
      })
      .from(templates)
    expect(rows).toContainEqual({ id: left.id, name: "Left behind", by: null })
    expect(rows.map(({ name }) => name)).not.toContain("Goes too")
  },
  TEST_TIMEOUT,
)
