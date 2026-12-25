// Kept out of server.ts so tests can drive it with PGlite.

import { and, arrayContains, asc, eq, ne } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings } from "@/db/schema"
import { drawingListColumns } from "@/features/drawings/list-columns"
import { visibleLiveTo, visibleTo } from "@/features/spaces/access"

/**
 * The drawings that link to this one, among those the member can see. Others
 * are left out without a trace, as are those in the trash. Nothing for a
 * drawing the member can't see either.
 *
 * shortcut: reads every drawing's `linkedIds`, not the scenes. Give the column
 * a GIN index if an instance ever holds enough drawings to notice.
 */
export async function drawingsLinkingTo(
  db: Db,
  userId: string,
  drawingId: string,
) {
  const [target] = await db
    .select({ id: drawings.id })
    .from(drawings)
    .where(and(eq(drawings.id, drawingId), visibleTo(drawings, userId)))
  if (!target) return []
  const { id, name, space } = drawingListColumns
  return db
    .select({ id, name, space })
    .from(drawings)
    .where(
      and(
        arrayContains(drawings.linkedIds, [drawingId]),
        ne(drawings.id, drawingId),
        visibleLiveTo(drawings, userId),
      ),
    )
    .orderBy(asc(drawings.name), asc(drawings.id))
}
