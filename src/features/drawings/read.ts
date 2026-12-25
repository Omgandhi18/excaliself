// Reads of one drawing for clients outside the editor: the MCP tools and the
// REST API.

import { and, eq } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings } from "@/db/schema"
import { rooms } from "@/features/collab/room-registry"
import { roomElements } from "@/features/collab/room-session"
import { type Actor, visibleLiveTo } from "@/features/spaces/access"
import { parseScene } from "./search"

/** A drawing the member can see that is not trashed; null for any other id. */
export async function findDrawing(db: Db, actor: Actor, id: string) {
  const [drawing] = await db
    .select({
      name: drawings.name,
      data: drawings.data,
      space: drawings.space,
      folderId: drawings.folderId,
      updatedAt: drawings.updatedAt,
    })
    .from(drawings)
    .where(and(eq(drawings.id, id), visibleLiveTo(drawings, actor)))
  return drawing ?? null
}

/**
 * The scene now, with the stored scene around it: a live Room holds newer
 * edits than the stored one.
 */
export async function currentScene(id: string, data: string) {
  const live = await roomElements(rooms, id)
  const stored = parseScene(data)
  const elements: Record<string, unknown>[] | undefined =
    live ?? stored?.elements
  if (!elements)
    throw new Error("This drawing's data is damaged and can't be read.")
  return { elements, stored }
}
