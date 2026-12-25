// Mentions in the database. Who can be mentioned is who can see the drawing,
// asked again on every write and every read.

import { and, desc, eq, inArray, isNull, notInArray } from "drizzle-orm"
import type { Db } from "@/db"
import {
  commentMentions,
  comments,
  commentThreads,
  drawings,
  users,
} from "@/db/schema"
import { userDisplayName, userInitials } from "@/features/account/display-name"
import { drawingListColumns } from "@/features/drawings/list-columns"
import { viewersOf, visibleLiveTo } from "@/features/spaces/access"
import { mentionedPeople } from "./mentions"

type Reader = Pick<Db, "select">

/** How many mentions the member's list shows, the newest. */
const MAX_LISTED = 50
/** Characters of the comment shown with a mention. */
export const EXCERPT_LENGTH = 200

/** Who else can see a drawing, by name. */
async function otherViewers(db: Reader, userId: string, drawingId: string) {
  const ids = (await viewersOf(db, drawingId)).filter((id) => id !== userId)
  if (ids.length === 0) return []
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      image: users.image,
    })
    .from(users)
    .where(inArray(users.id, ids))
  return rows.map((user) => ({
    id: user.id,
    name: userDisplayName(user),
    initials: userInitials(user),
    image: user.image,
  }))
}

/** Who the member can mention on a drawing. Nobody on one they can't see. */
export async function mentionablePeople(
  db: Reader,
  userId: string,
  drawingId: string,
) {
  const [drawing] = await db
    .select({ id: drawings.id })
    .from(drawings)
    .where(and(eq(drawings.id, drawingId), visibleLiveTo(drawings, userId)))
  if (!drawing) return []
  const people = await otherViewers(db, userId, drawingId)
  return people.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Brings a comment's mentions in line with its text, in the transaction that
 * writes it. Those already there stay as they are, so an edit tells nobody
 * twice.
 */
export async function syncMentions(
  tx: Pick<Db, "select" | "insert" | "delete">,
  comment: { id: string; drawingId: string; authorId: string; body: string },
): Promise<void> {
  const mentioned = comment.body.includes("@")
    ? mentionedPeople(
        comment.body,
        await otherViewers(tx, comment.authorId, comment.drawingId),
      )
    : []
  const ids = mentioned.map(({ id }) => id)
  await tx
    .delete(commentMentions)
    .where(
      and(
        eq(commentMentions.commentId, comment.id),
        notInArray(commentMentions.userId, ids),
      ),
    )
  if (mentioned.length === 0) return
  const createdAt = new Date()
  await tx
    .insert(commentMentions)
    .values(
      mentioned.map(({ id, name }) => ({
        commentId: comment.id,
        userId: id,
        name,
        createdAt,
      })),
    )
    .onConflictDoNothing()
}

/** The mentions of a member on drawings they can see and that aren't trashed. */
const mentionsOf = (userId: string) =>
  and(eq(commentMentions.userId, userId), visibleLiveTo(drawings, userId))

export async function listMentions(db: Reader, userId: string) {
  const rows = await db
    .select({
      commentId: comments.id,
      threadId: comments.threadId,
      drawingId: drawings.id,
      drawingName: drawingListColumns.name,
      body: comments.body,
      via: comments.via,
      createdAt: commentMentions.createdAt,
      readAt: commentMentions.readAt,
      author: { name: users.name, email: users.email, image: users.image },
    })
    .from(commentMentions)
    .innerJoin(comments, eq(comments.id, commentMentions.commentId))
    .innerJoin(commentThreads, eq(commentThreads.id, comments.threadId))
    .innerJoin(drawings, eq(drawings.id, commentThreads.drawingId))
    .leftJoin(users, eq(users.id, comments.authorId))
    .where(mentionsOf(userId))
    .orderBy(desc(commentMentions.createdAt))
    .limit(MAX_LISTED)
  return rows.map(({ author, body, readAt, ...mention }) => ({
    ...mention,
    excerpt: body.slice(0, EXCERPT_LENGTH),
    unread: readAt === null,
    author: author && {
      name: userDisplayName(author),
      initials: userInitials(author),
      image: author.image,
    },
  }))
}

/** Marks the member's mentions as read: those in one thread, or all of them. */
export async function readMentions(
  db: Pick<Db, "select" | "update">,
  userId: string,
  threadId?: string,
): Promise<void> {
  await db
    .update(commentMentions)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(commentMentions.userId, userId),
        isNull(commentMentions.readAt),
        threadId === undefined
          ? undefined
          : inArray(
              commentMentions.commentId,
              db
                .select({ id: comments.id })
                .from(comments)
                .where(eq(comments.threadId, threadId)),
            ),
      ),
    )
}
