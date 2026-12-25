// The drawing lists of the MCP tools and the REST API. The app's own
// listDrawings returns everything the member can see, scene text included, for
// search in the browser.

import { and, desc, eq, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings, users } from "@/db/schema"
import { userDisplayName } from "@/features/account/display-name"
import type { listDrawings } from "@/features/drawings/list"
import { drawingListColumns } from "@/features/drawings/list-columns"
import { matchDrawing } from "@/features/drawings/search"
import { type Actor, visibleLiveTo } from "@/features/spaces/access"

/** Those that match by name first, then by text; each group stays in its order. */
export function searchDrawings(
  all: Awaited<ReturnType<typeof listDrawings>>,
  query: string,
  space?: string,
) {
  return all
    .flatMap((drawing) => {
      if (space && drawing.space !== space) return []
      const found = matchDrawing(drawing, query)
      return found ? [{ drawing, ...found }] : []
    })
    .sort((a, b) => Number(b.match === "name") - Number(a.match === "name"))
}

/** The drawings the member can see that match, newest edit first, and how many. */
export async function pageOfDrawings(
  db: Db,
  actor: Actor,
  filter: {
    space?: string
    folderId?: string
    limit: number
    offset?: number
  },
) {
  const { id, name, space, folderId, updatedAt } = drawingListColumns
  const rows = await db
    .select({
      drawing: { id, name, space, folderId, updatedAt },
      creator: { name: users.name, email: users.email },
      total: sql<number>`count(*) over ()::int`,
    })
    .from(drawings)
    .leftJoin(users, eq(users.id, drawings.createdBy))
    .where(
      and(
        visibleLiveTo(drawings, actor),
        filter.space ? eq(drawings.space, filter.space) : undefined,
        filter.folderId ? eq(drawings.folderId, filter.folderId) : undefined,
      ),
    )
    // A move gives many drawings one time: the id keeps their order fixed.
    .orderBy(desc(drawings.updatedAt), drawings.id)
    .limit(filter.limit)
    .offset(filter.offset ?? 0)
  return {
    total: rows[0]?.total ?? 0,
    list: rows.map(({ drawing, creator }) => ({
      ...drawing,
      creator: creator && { name: userDisplayName(creator) },
    })),
  }
}
