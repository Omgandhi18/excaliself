// What a Room loads on spin-up and writes back.

import { and, eq, lt, notInArray, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { qualified } from "@/db/qualified"
import { drawingFiles, drawings, workshops } from "@/db/schema"
import { sceneIndex } from "@/features/drawings/scene-index"
import { referencedFileIds } from "@/features/drawings/scene-write"
import type { AccessRow } from "@/features/spaces/access"
import {
  keepVersion,
  keepVersionImages,
  lastKeptAt,
  type VersionClock,
  versionIsDue,
} from "@/features/versions/store"
import type { Workshop } from "@/features/workshop/workshop"
import type { SceneElement } from "./protocol"
import { reconcileElements } from "./reconcile"
import { DELETED_ELEMENT_TIMEOUT_MS } from "./scene-sync"

/**
 * What a Room keeps between saves, so a save reads nothing back. The Room is
 * the scene's only writer while it is open.
 */
export type SaveState = {
  /**
   * The stored scene without its elements: `appState` and the file header.
   * Null after a failed save: a Room that outlives its last seat to retry is
   * no longer the only writer.
   */
  envelope: Record<string, unknown> | null
  /** The images the last save found in use. Null before the first save. */
  fileIds: ReadonlySet<string> | null
  /** When unused images were last dropped, in epoch ms. */
  sweptAt: number
  /** Tells when the next version is due. Missing when the drawing is gone. */
  clock?: VersionClock
  /** The workshop to store with the scene. Missing or null: none. */
  workshop?: Workshop | null
  /** It as last stored, to write it only when it changed. */
  storedWorkshop?: string | null
}

/** The stored scene plus what the live badge's access check needs. */
export type StoredScene = {
  elements: SceneElement[]
  saveState: SaveState
  /** Null when the drawing is gone. */
  access: AccessRow | null
  /** False when the stored JSON could not be read. */
  readable: boolean
}

/** Lenient like `restore()`: our own data, so defaults beat dropping elements. */
export function toRoomElements(value: unknown): SceneElement[] {
  if (!Array.isArray(value)) return []
  const elements: SceneElement[] = []
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry))
      continue
    const element = entry as Record<string, unknown>
    if (typeof element.id !== "string" || !element.id) continue
    elements.push({
      ...element,
      id: element.id,
      version: typeof element.version === "number" ? element.version : 1,
      versionNonce:
        typeof element.versionNonce === "number" ? element.versionNonce : 0,
    })
  }
  return elements
}

/** Null when unreadable; a blank drawing is `{}`. */
export function parseStoredObject(
  data: string | null | undefined,
): Record<string, unknown> | null {
  if (!data) return {}
  try {
    const parsed: unknown = JSON.parse(data)
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
      return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

/**
 * Unreadable JSON comes back empty with `readable: false`, so no Room opens
 * on it and that emptiness never overwrites the file.
 */
export function parseStoredScene(data: string | null | undefined): {
  elements: SceneElement[]
  /** Everything else in the scene. */
  envelope: Record<string, unknown>
  readable: boolean
} {
  const stored = parseStoredObject(data)
  if (!stored) return { elements: [], envelope: {}, readable: false }
  const { elements, ...envelope } = stored
  return { elements: toRoomElements(elements), envelope, readable: true }
}

export async function loadRoomScene(
  db: Db,
  drawingId: string,
): Promise<StoredScene> {
  const [drawing] = await db
    .select({
      data: drawings.data,
      space: drawings.space,
      createdBy: drawings.createdBy,
      savedAt: drawings.updatedAt,
      keptAt: lastKeptAt,
      workshop: sql<
        string | null
      >`(select ${workshops.data} from ${workshops} where ${workshops.drawingId} = ${qualified(drawings.id)})`,
    })
    .from(drawings)
    .where(eq(drawings.id, drawingId))
  const storedWorkshop = drawing?.workshop ?? null
  const { elements, envelope, readable } = parseStoredScene(drawing?.data)
  return {
    elements,
    readable,
    saveState: {
      envelope,
      fileIds: null,
      sweptAt: 0,
      ...(drawing && {
        clock: { savedAt: drawing.savedAt, keptAt: drawing.keptAt },
      }),
      ...(storedWorkshop && {
        // Early ones were stored without an id. Tabs drop a workshop that has
        // none, and then nobody could end it.
        workshop: { id: drawingId, ...JSON.parse(storedWorkshop) } as Workshop,
        storedWorkshop,
      }),
    },
    access: drawing
      ? { space: drawing.space, createdBy: drawing.createdBy }
      : null,
  }
}

/** Stores the Room's workshop when it changed, or drops it when it ended. */
async function saveWorkshop(db: Db, drawingId: string, state: SaveState) {
  const data = state.workshop ? JSON.stringify(state.workshop) : null
  if (data === (state.storedWorkshop ?? null)) return
  if (data === null)
    await db.delete(workshops).where(eq(workshops.drawingId, drawingId))
  else
    await db
      .insert(workshops)
      // From the drawing, so one deleted meanwhile is no error.
      .select(
        db
          .select({
            drawingId: drawings.id,
            data: sql<string>`${data}`.as("data"),
          })
          .from(drawings)
          .where(eq(drawings.id, drawingId)),
      )
      .onConflictDoUpdate({ target: workshops.drawingId, set: { data } })
  state.storedWorkshop = data
}

/** An upload can land before its image's scene update, so new rows are kept this long. */
export const FILE_GRACE_MS = 60 * 60 * 1000

/**
 * Writes a Room's scene, bumps `updatedAt` and drops images nothing uses. Not
 * guarded on `deletedAt`, so a trash mid-session keeps guest work for a restore.
 * After a failed save it merges with what is stored, and resolves with that.
 */
export async function saveRoomScene(
  db: Db,
  drawingId: string,
  elements: SceneElement[],
  state: SaveState,
): Promise<SceneElement[] | undefined> {
  const now = Date.now()
  let { envelope } = state
  let scene = elements
  let stored: SceneElement[] | undefined
  // Undo brings a deleted image back as "saved" and nothing re-uploads it,
  // so recent tombstones keep their bytes.
  const usedFileIds = () =>
    referencedFileIds(scene, now - DELETED_ELEMENT_TIMEOUT_MS)
  let used = usedFileIds()
  // Rows go unused when an image leaves the scene, or when an upload's element
  // never arrives. The second leaves no trace here, hence the time limit.
  const sweep =
    !envelope ||
    now - state.sweptAt > FILE_GRACE_MS ||
    [...(state.fileIds ?? [])].some((fileId) => !used.has(fileId))
  const write = (tx: Pick<Db, "update">) =>
    tx
      .update(drawings)
      .set({
        data: JSON.stringify({ ...envelope, elements: scene }),
        ...sceneIndex(scene),
        updatedAt: new Date(now),
      })
      .where(eq(drawings.id, drawingId))

  const { clock } = state
  const keep = clock !== undefined && versionIsDue(clock, new Date(now))

  state.envelope = null
  if (sweep || keep)
    await db.transaction(async (tx) => {
      if (keep) await keepVersion(tx, drawingId, new Date(now))
      if (!envelope) {
        const [drawing] = await tx
          .select({ data: drawings.data })
          .from(drawings)
          .where(eq(drawings.id, drawingId))
          .for("update")
        const parsed = parseStoredScene(drawing?.data)
        envelope = parsed.envelope
        stored = parsed.elements
        scene = reconcileElements(stored, elements, {})
        used = usedFileIds()
      }
      await write(tx)
      if (!sweep) return
      const unused = and(
        eq(drawingFiles.drawingId, drawingId),
        lt(drawingFiles.createdAt, new Date(now - FILE_GRACE_MS)),
        notInArray(drawingFiles.fileId, [...used]),
      )
      await keepVersionImages(tx, drawingId, unused)
      await tx.delete(drawingFiles).where(unused)
    })
  else await write(db)

  // Last: a revealed note leaves the workshop only once the scene has it. If
  // the server stops in between, it is in both, and the reveal can be repeated.
  await saveWorkshop(db, drawingId, state)

  // Only once it is stored: a failed save must sweep again.
  state.envelope = envelope
  state.fileIds = used
  if (sweep) state.sweptAt = now
  if (clock)
    state.clock = {
      savedAt: new Date(now),
      keptAt: keep ? new Date(now) : clock.keptAt,
    }
  return stored
}
