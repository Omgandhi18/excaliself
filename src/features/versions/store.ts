// Version history: past scenes of a drawing, taken by both scene writers.

import { randomUUID } from "node:crypto"
import {
  and,
  desc,
  eq,
  inArray,
  isNull,
  notInArray,
  type SQL,
  sql,
} from "drizzle-orm"
import type { Db } from "@/db"
import { qualified } from "@/db/qualified"
import {
  drawingFiles,
  drawings,
  drawingVersionFiles,
  drawingVersions,
  PRIVATE_SPACE,
} from "@/db/schema"
import { bytesToDataUrl } from "@/features/drawings/file-bytes"
import { MAX_NAME_LENGTH } from "@/features/drawings/list-columns"
import type { PersistedFile } from "@/features/drawings/scene"
import { insertPreparedDrawing } from "@/features/drawings/scene-import"
import { sceneIndex } from "@/features/drawings/scene-index"
import { referencedFileIds } from "@/features/drawings/scene-write"
import { lockPlacement } from "@/features/folders/ownership"
import type { Tx } from "@/features/folders/tree-lock"
import { editableBy } from "@/features/spaces/access"
import { CHECKPOINT_MS, MAX_VERSIONS, SESSION_GAP_MS } from "./limits"

/** When a drawing was last saved, and when a version of it was last kept. */
export type VersionClock = { savedAt: Date; keptAt: Date }

/**
 * Column of a `drawings` select. A drawing without versions counts from its
 * creation.
 */
export const lastKeptAt =
  sql`coalesce((select max(${drawingVersions.createdAt}) from ${drawingVersions} where ${drawingVersions.drawingId} = ${qualified(drawings.id)}), ${drawings.createdAt})`.mapWith(
    drawings.createdAt,
  )

/**
 * Whether a scene writer must keep the stored scene before it writes over it:
 * an editing session starts, or a long one is due a checkpoint. Reads nothing,
 * as a writer asks on every save.
 */
export const versionIsDue = ({ savedAt, keptAt }: VersionClock, now: Date) =>
  now.getTime() - savedAt.getTime() >= SESSION_GAP_MS ||
  now.getTime() - keptAt.getTime() >= CHECKPOINT_MS

/** The fileIds some version of the drawing uses. */
const versionFileIds = (drawingId: string) =>
  sql`(select unnest(${drawingVersions.fileIds}) from ${drawingVersions} where ${drawingVersions.drawingId} = ${drawingId})`

/**
 * Keeps the drawing's stored scene as a version, unless it is empty or the
 * latest version holds the same. Locks the drawing row, so two writers can't
 * both keep one. `liveElements`: the scene of the drawing's open Room, newer
 * than the stored one.
 */
export async function keepVersion(
  tx: Tx,
  drawingId: string,
  now: Date,
  liveElements: readonly Record<string, unknown>[] | null = null,
): Promise<void> {
  const [stored] = await tx
    .select({ data: drawings.data, savedAt: drawings.updatedAt })
    .from(drawings)
    .where(eq(drawings.id, drawingId))
    .for("update")
  const version = stored && toVersion(stored.data, liveElements)
  if (!version) return
  const [latest] = await tx
    .select({ data: drawingVersions.data })
    .from(drawingVersions)
    .where(eq(drawingVersions.drawingId, drawingId))
    .orderBy(desc(drawingVersions.createdAt))
    .limit(1)
  if (latest?.data === version.data) return

  await tx.insert(drawingVersions).values({
    id: randomUUID(),
    drawingId,
    ...version,
    savedAt: liveElements ? now : stored.savedAt,
    createdAt: now,
  })
  await pruneVersions(tx, drawingId)
}

/**
 * The scene without deleted elements, as versions and templates keep it. Null
 * when unreadable or empty.
 */
export function toVersion(
  data: string,
  liveElements: readonly Record<string, unknown>[] | null,
): { data: string; fileIds: string[] } | null {
  let scene: { elements?: unknown } | null
  try {
    scene = JSON.parse(data)
  } catch {
    return null
  }
  const all = liveElements ?? scene?.elements
  if (!Array.isArray(all)) return null
  const elements = all.filter(
    (element): element is Record<string, unknown> =>
      typeof element === "object" && element !== null && !element.isDeleted,
  )
  if (elements.length === 0) return null
  return {
    data: JSON.stringify({ ...scene, elements }),
    fileIds: [...referencedFileIds(elements)],
  }
}

/** Keeps the newest `MAX_VERSIONS`, then drops images no version uses. */
async function pruneVersions(tx: Tx, drawingId: string) {
  const stale = tx
    .select({ id: drawingVersions.id })
    .from(drawingVersions)
    .where(eq(drawingVersions.drawingId, drawingId))
    .orderBy(desc(drawingVersions.createdAt), desc(drawingVersions.id))
    .offset(MAX_VERSIONS)
  await tx.delete(drawingVersions).where(inArray(drawingVersions.id, stale))
  await tx
    .delete(drawingVersionFiles)
    .where(
      and(
        eq(drawingVersionFiles.drawingId, drawingId),
        sql`${drawingVersionFiles.fileId} not in ${versionFileIds(drawingId)}`,
      ),
    )
}

/**
 * Call before deleting the drawing_files rows that `where` matches. Rows a
 * version still uses move to drawing_version_files instead of being lost.
 */
export async function keepVersionImages(
  tx: Tx,
  drawingId: string,
  where: SQL | undefined,
): Promise<void> {
  await tx
    .insert(drawingVersionFiles)
    .select(
      tx
        .select({
          drawingId: drawingFiles.drawingId,
          fileId: drawingFiles.fileId,
          mimeType: drawingFiles.mimeType,
          bytes: drawingFiles.bytes,
        })
        .from(drawingFiles)
        .where(
          and(
            eq(drawingFiles.drawingId, drawingId),
            where,
            sql`${drawingFiles.fileId} in ${versionFileIds(drawingId)}`,
          ),
        ),
    )
    .onConflictDoNothing()
}

/**
 * Whose history a member can open: drawings they can edit. Old scenes can hold
 * what was taken out since, so those who can only view don't get them, like
 * the trash.
 */
const historyOf = (userId: string) =>
  and(editableBy(drawings, userId), isNull(drawings.deletedAt))

/** A drawing's versions, newest first. Empty when the caller can't edit it. */
export async function listVersions(
  db: Db,
  userId: string,
  drawingId: string,
): Promise<{ id: string; savedAt: Date }[]> {
  return db
    .select({ id: drawingVersions.id, savedAt: drawingVersions.savedAt })
    .from(drawingVersions)
    .innerJoin(drawings, eq(drawings.id, drawingVersions.drawingId))
    .where(and(eq(drawingVersions.drawingId, drawingId), historyOf(userId)))
    .orderBy(desc(drawingVersions.createdAt))
}

/** One version, joined to its drawing under the access rule. */
async function findVersion(db: Db | Tx, userId: string, versionId: string) {
  const [version] = await db
    .select({
      data: drawingVersions.data,
      fileIds: drawingVersions.fileIds,
      drawingId: drawingVersions.drawingId,
      name: drawings.name,
    })
    .from(drawingVersions)
    .innerJoin(drawings, eq(drawings.id, drawingVersions.drawingId))
    .where(and(eq(drawingVersions.id, versionId), historyOf(userId)))
  return version ?? null
}

const imageColumns = (
  table: typeof drawingFiles | typeof drawingVersionFiles,
) => ({
  fileId: table.fileId,
  mimeType: table.mimeType,
  bytes: table.bytes,
})

/**
 * A version for its preview: its scene, and the images the drawing no longer
 * has. The canvas has the others. Null when the caller can't edit the drawing.
 */
export async function readVersion(
  db: Db,
  userId: string,
  versionId: string,
): Promise<{ data: string; files: PersistedFile[] } | null> {
  const version = await findVersion(db, userId, versionId)
  if (!version) return null
  const { drawingId, fileIds, data } = version
  const live = db
    .select({ fileId: drawingFiles.fileId })
    .from(drawingFiles)
    .where(eq(drawingFiles.drawingId, drawingId))
  const files = await db
    .select(imageColumns(drawingVersionFiles))
    .from(drawingVersionFiles)
    .where(
      and(
        eq(drawingVersionFiles.drawingId, drawingId),
        inArray(drawingVersionFiles.fileId, fileIds),
        notInArray(drawingVersionFiles.fileId, live),
      ),
    )
  return {
    data,
    files: files.map(({ bytes, ...file }) => ({
      ...file,
      // PGlite answers with a plain Uint8Array.
      dataUrl: bytesToDataUrl(file.mimeType, Buffer.from(bytes)),
    })),
  }
}

/**
 * What a member's tab needs before it puts a version on its canvas: the
 * drawing as it is now is kept as a version, and images only the version still
 * has are the drawing's again. The scene itself is written by the drawing's
 * one writer, from that tab's edit.
 */
export async function prepareRestore(
  db: Db,
  userId: string,
  { drawingId, versionId }: { drawingId: string; versionId: string },
  liveElements: readonly Record<string, unknown>[] | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    const version = await findVersion(tx, userId, versionId)
    if (version?.drawingId !== drawingId) throw new Error("Version not found")
    // Not held to the image cap: what the restore takes off the canvas is
    // dropped after it, and the version's own images fit when it was current.
    await tx
      .insert(drawingFiles)
      .select(
        tx
          .select({
            id: sql<string>`gen_random_uuid()::text`.as("id"),
            drawingId: drawingVersionFiles.drawingId,
            fileId: drawingVersionFiles.fileId,
            mimeType: drawingVersionFiles.mimeType,
            bytes: drawingVersionFiles.bytes,
            createdAt: sql<Date>`now()`.as("createdAt"),
          })
          .from(drawingVersionFiles)
          .where(
            and(
              eq(drawingVersionFiles.drawingId, drawingId),
              inArray(drawingVersionFiles.fileId, version.fileIds),
            ),
          ),
      )
      .onConflictDoNothing()
    // Last: this may drop the oldest version, which can be the one restored.
    await keepVersion(tx, drawingId, new Date(), liveElements)
  })
}

const RESTORED_SUFFIX = " (restored)"

/**
 * Restores a version as a new Private drawing at the root, with its images.
 * Images whose bytes are gone show the placeholder.
 */
export async function restoreVersionAsCopy(
  db: Db,
  userId: string,
  versionId: string,
): Promise<string> {
  return db.transaction(async (tx) => {
    await lockPlacement(tx, userId, null, PRIVATE_SPACE)
    const version = await findVersion(tx, userId, versionId)
    if (!version) throw new Error("Version not found")

    const usedIn = (table: typeof drawingFiles | typeof drawingVersionFiles) =>
      and(
        eq(table.drawingId, version.drawingId),
        inArray(table.fileId, version.fileIds),
      )
    const kept = await tx
      .select(imageColumns(drawingVersionFiles))
      .from(drawingVersionFiles)
      .where(usedIn(drawingVersionFiles))
    const live = await tx
      .select(imageColumns(drawingFiles))
      .from(drawingFiles)
      .where(usedIn(drawingFiles))
    const files = new Map([...kept, ...live].map((file) => [file.fileId, file]))

    const scene = JSON.parse(version.data) as {
      elements: Record<string, unknown>[]
    }
    const elements = scene.elements.map((element) =>
      element.type === "image" && typeof element.fileId === "string"
        ? {
            ...element,
            status: files.has(element.fileId) ? "saved" : "error",
          }
        : element,
    )
    const now = new Date()
    return insertPreparedDrawing(
      tx,
      {
        data: JSON.stringify({ ...scene, elements }),
        ...sceneIndex(elements),
        files: [...files.values()],
        skippedImages: 0,
      },
      {
        // Cut so it still fits the name limit.
        name:
          version.name.slice(0, MAX_NAME_LENGTH - RESTORED_SUFFIX.length) +
          RESTORED_SUFFIX,
        folderId: null,
        space: PRIVATE_SPACE,
        createdBy: userId,
        createdAt: now,
        updatedAt: now,
      },
    )
  })
}
