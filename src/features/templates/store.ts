// Templates: scenes kept to start new drawings from. A template belongs to a
// space and follows its access rule. Kept out of server.ts so tests can drive
// it with PGlite.

import { randomUUID } from "node:crypto"
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm"
import type { Db } from "@/db"
import {
  drawingFiles,
  drawings,
  type Space,
  templateFiles,
  templates,
} from "@/db/schema"
import { sceneIndex } from "@/features/drawings/scene-index"
import { parseSceneElements } from "@/features/drawings/search"
import { lockPlacement } from "@/features/folders/ownership"
import { lockFolderTreeOf } from "@/features/folders/tree-lock"
import { editableBy, inSpacesOf } from "@/features/spaces/access"
import { toVersion } from "@/features/versions/store"

/** Every template the member can see, by name. */
export async function listTemplates(db: Db, userId: string) {
  return db
    .select({
      id: templates.id,
      name: templates.name,
      space: templates.space,
    })
    .from(templates)
    .where(inSpacesOf(templates, userId))
    .orderBy(asc(templates.name), asc(templates.id))
}

/**
 * Saves a drawing's scene and images as a template in the drawing's space.
 * False when the drawing is empty. What was deleted from the canvas is left
 * out. `liveElements`: the scene of the drawing's open Room, newer than the
 * stored one.
 */
export async function saveTemplate(
  db: Db,
  userId: string,
  { drawingId, name }: { drawingId: string; name: string },
  liveElements: readonly Record<string, unknown>[] | null,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [space] = await lockFolderTreeOf(tx, "place", userId, drawings, [
      drawingId,
    ])
    if (space === undefined) throw new Error("Drawing not found")
    const [source] = await tx
      .select({ data: drawings.data })
      .from(drawings)
      .where(
        and(
          eq(drawings.id, drawingId),
          eq(drawings.space, space),
          editableBy(drawings, userId),
          isNull(drawings.deletedAt),
        ),
      )
    if (!source) throw new Error("Drawing not found")
    const scene = toVersion(source.data, liveElements)
    if (!scene) return false

    const id = randomUUID()
    await tx.insert(templates).values({
      id,
      name,
      data: scene.data,
      space,
      createdBy: userId,
      createdAt: new Date(),
    })
    // In SQL, so the images never pass through the app.
    await tx.insert(templateFiles).select(
      tx
        .select({
          templateId: sql<string>`${id}`.as("templateId"),
          fileId: drawingFiles.fileId,
          mimeType: drawingFiles.mimeType,
          bytes: drawingFiles.bytes,
        })
        .from(drawingFiles)
        .where(
          and(
            eq(drawingFiles.drawingId, drawingId),
            inArray(drawingFiles.fileId, scene.fileIds),
          ),
        ),
    )
    return true
  })
}

/** A new drawing that starts as a copy of a template the member can see. */
export async function insertFromTemplate(
  db: Db,
  userId: string,
  input: {
    templateId: string
    name: string
    folderId: string | null
    space: Space
  },
): Promise<{ id: string; space: Space }> {
  return db.transaction(async (tx) => {
    // Inside a folder the drawing takes the folder's space.
    const space = await lockPlacement(tx, userId, input.folderId, input.space)
    const [template] = await tx
      .select({ data: templates.data })
      .from(templates)
      .where(
        and(eq(templates.id, input.templateId), inSpacesOf(templates, userId)),
      )
      // Held, so a delete can't take its images before they are copied.
      .for("share")
    if (!template) throw new Error("Template not found")
    const id = randomUUID()
    const now = new Date()
    await tx.insert(drawings).values({
      id,
      name: input.name,
      data: template.data,
      ...sceneIndex(parseSceneElements(template.data) ?? []),
      folderId: input.folderId,
      space,
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    })
    await tx.insert(drawingFiles).select(
      tx
        .select({
          id: sql<string>`gen_random_uuid()::text`.as("id"),
          drawingId: sql<string>`${id}`.as("drawingId"),
          fileId: templateFiles.fileId,
          mimeType: templateFiles.mimeType,
          bytes: templateFiles.bytes,
          createdAt: sql<Date>`now()`.as("createdAt"),
        })
        .from(templateFiles)
        .where(eq(templateFiles.templateId, input.templateId)),
    )
    return { id, space }
  })
}

/** For good: templates have no trash. Drawings made from it stay. */
export async function deleteTemplate(
  db: Db,
  userId: string,
  id: string,
): Promise<void> {
  const deleted = await db
    .delete(templates)
    .where(and(eq(templates.id, id), editableBy(templates, userId)))
    .returning({ id: templates.id })
  if (deleted.length === 0) throw new Error("Template not found")
}
