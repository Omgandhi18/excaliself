"use server"

// The app's comment server functions. Every write tells the tabs that can see
// the drawing to refetch, except the caller's, which does so by itself.

import { createMiddleware, createServerFn } from "@tanstack/react-start"
import { getRequest, getRequestHeader } from "@tanstack/react-start/server"
import { z } from "zod"
import { db } from "@/db"
import { listUpdates } from "@/features/list-updates/hub"
import { notifyComments } from "@/features/list-updates/notify"
import { commentsChanged, TAB_HEADER } from "@/features/list-updates/protocol"
import { originOf } from "@/features/oauth/endpoints"
import { authMiddleware } from "@/middleware/auth"
import { m } from "@/paraglide/messages"
import { announceMentions } from "./announce"
import { MAX_COMMENT_LENGTH } from "./limits"
import { listMentions, mentionablePeople, readMentions } from "./mention-store"
import {
  addReply,
  CommentRefused,
  createThread,
  deleteComment,
  editComment,
  listThreads,
  markRead,
  setResolved,
} from "./store"

const coordinate = z.number().finite()
const fraction = z.number().finite().min(0).max(1)
const anchor = z.union([
  z.object({
    x: coordinate,
    y: coordinate,
    elementId: z.string().min(1).max(64),
    offsetX: fraction,
    offsetY: fraction,
  }),
  z.object({ x: coordinate, y: coordinate }),
])
const REFUSALS = {
  empty: m.comments_error_empty,
  "too-long": () => m.comments_error_too_long({ max: MAX_COMMENT_LENGTH }),
  resolved: m.comments_error_resolved,
  "no-drawing": m.comments_error_no_drawing,
  "no-comment": m.comments_error_no_comment,
} satisfies Record<CommentRefused["reason"], () => string>

/** The store's refusals, in the member's language. The UI shows the message. */
const refusalsMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next()
  } catch (error) {
    if (error instanceof CommentRefused)
      throw new Error(REFUSALS[error.reason]())
    throw error
  }
})

const callerTab = () => getRequestHeader(TAB_HEADER)

/** After the text of a comment changed. Slack can be slow, so nobody waits. */
async function announceComment(drawingId: string) {
  await notifyComments(db, drawingId, callerTab())
  void announceMentions(db, originOf(getRequest()))
}

// The store trims and checks the limit; this only bounds the payload.
const body = z.string().max(20_000)

export const getCommentThreads = createServerFn({ method: "GET" })
  .middleware([authMiddleware, refusalsMiddleware])
  .validator(z.string())
  .handler(({ data: drawingId, context }) =>
    listThreads(db, context.session.user.id, drawingId),
  )

export const startCommentThread = createServerFn({ method: "POST" })
  .middleware([authMiddleware, refusalsMiddleware])
  .validator(z.object({ drawingId: z.string(), anchor, body }))
  .handler(async ({ data, context }) => {
    const id = await createThread(db, context.session.user.id, data)
    await announceComment(data.drawingId)
    return id
  })

export const replyToCommentThread = createServerFn({ method: "POST" })
  .middleware([authMiddleware, refusalsMiddleware])
  .validator(z.object({ threadId: z.string(), body }))
  .handler(async ({ data, context }) => {
    const drawingId = await addReply(db, context.session.user.id, data)
    await announceComment(drawingId)
  })

export const resolveCommentThread = createServerFn({ method: "POST" })
  .middleware([authMiddleware, refusalsMiddleware])
  .validator(z.object({ threadId: z.string(), resolved: z.boolean() }))
  .handler(async ({ data, context }) => {
    const drawingId = await setResolved(
      db,
      context.session.user.id,
      data.threadId,
      data.resolved,
    )
    await notifyComments(db, drawingId, callerTab())
  })

export const editOwnComment = createServerFn({ method: "POST" })
  .middleware([authMiddleware, refusalsMiddleware])
  .validator(z.object({ commentId: z.string(), body }))
  .handler(async ({ data, context }) => {
    const drawingId = await editComment(
      db,
      context.session.user.id,
      data.commentId,
      data.body,
    )
    await announceComment(drawingId)
  })

export const deleteOwnComment = createServerFn({ method: "POST" })
  .middleware([authMiddleware, refusalsMiddleware])
  .validator(z.string())
  .handler(async ({ data: commentId, context }) => {
    const drawingId = await deleteComment(
      db,
      context.session.user.id,
      commentId,
    )
    await notifyComments(db, drawingId, callerTab())
  })

/** Only the caller's other tabs care. */
export const markCommentThreadRead = createServerFn({ method: "POST" })
  .middleware([authMiddleware, refusalsMiddleware])
  .validator(z.string())
  .handler(async ({ data: threadId, context }) => {
    const userId = context.session.user.id
    const drawingId = await markRead(db, userId, threadId)
    listUpdates.notify(commentsChanged(drawingId), {
      to: [userId],
      exceptTab: callerTab(),
    })
  })

/** Who the caller can mention on a drawing: everyone else who sees it. */
export const getMentionablePeople = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(({ data: drawingId, context }) =>
    mentionablePeople(db, context.session.user.id, drawingId),
  )

export const getMentions = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(({ context }) => listMentions(db, context.session.user.id))

/** Marks the caller's mentions as read: one thread's, or all of them. */
export const markMentionsRead = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ threadId: z.string().optional() }))
  .handler(({ data, context }) =>
    readMentions(db, context.session.user.id, data.threadId),
  )
