// Tells the world about new mentions, after the comment is stored: the
// members' open tabs, and Slack when the instance has a webhook.

import { eq, inArray, isNull } from "drizzle-orm"
import type { Db } from "@/db"
import {
  commentMentions,
  comments,
  commentThreads,
  drawings,
  TEAM_SPACE,
  users,
} from "@/db/schema"
import { env } from "@/env"
import { userDisplayName } from "@/features/account/display-name"
import { drawingLink } from "@/features/drawing-links/link"
import { listUpdates } from "@/features/list-updates/hub"
import { MENTIONS_CHANGED } from "@/features/list-updates/protocol"
import { m } from "@/paraglide/messages"
import { EXCERPT_LENGTH } from "./mention-store"
import { postToSlack, slackEscape } from "./slack"

/**
 * Announces every mention nobody was told about yet. Claims them first, so two
 * requests at once can't announce one twice. Never throws: the comment is
 * stored, and must not look failed. `origin`: where the app's links go.
 */
export async function announceMentions(db: Db, origin: string): Promise<void> {
  try {
    const claimed = await db
      .update(commentMentions)
      .set({ announcedAt: new Date() })
      .where(isNull(commentMentions.announcedAt))
      .returning({
        commentId: commentMentions.commentId,
        userId: commentMentions.userId,
        name: commentMentions.name,
      })
    if (claimed.length === 0) return
    listUpdates.notify(MENTIONS_CHANGED, {
      to: [...new Set(claimed.map(({ userId }) => userId))],
    })
    if (env.SLACK_WEBHOOK_URL)
      await tellSlack(db, env.SLACK_WEBHOOK_URL, claimed, origin)
  } catch (error) {
    console.error("[mentions] could not announce", error)
  }
}

/**
 * One message for each comment. A channel's readers can be others than the
 * drawing's, so only a comment in Team, which is for everyone, is quoted with
 * its drawing's name. Elsewhere the message says who and links to the comment,
 * which opens only for those who can see it.
 */
async function tellSlack(
  db: Db,
  webhook: string,
  mentions: { commentId: string; name: string }[],
  origin: string,
) {
  const rows = await db
    .select({
      id: comments.id,
      body: comments.body,
      threadId: comments.threadId,
      drawingId: drawings.id,
      drawingName: drawings.name,
      space: drawings.space,
      author: { name: users.name, email: users.email },
    })
    .from(comments)
    .innerJoin(commentThreads, eq(commentThreads.id, comments.threadId))
    .innerJoin(drawings, eq(drawings.id, commentThreads.drawingId))
    .innerJoin(users, eq(users.id, comments.authorId))
    .where(
      inArray(
        comments.id,
        mentions.map(({ commentId }) => commentId),
      ),
    )
  await Promise.all(
    rows.map((row) => {
      const url = `${origin}${drawingLink(row.drawingId)}?thread=${row.threadId}`
      const people = {
        author: slackEscape(userDisplayName(row.author)),
        names: slackEscape(
          mentions
            .filter(({ commentId }) => commentId === row.id)
            .map(({ name }) => name)
            .join(", "),
        ),
      }
      if (row.space !== TEAM_SPACE)
        return postToSlack(
          webhook,
          m.slack_mention({
            ...people,
            link: `<${url}|${slackEscape(m.slack_mention_open())}>`,
          }),
        )
      const quote = slackEscape(row.body.slice(0, EXCERPT_LENGTH))
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n")
      return postToSlack(
        webhook,
        `${m.slack_mention_in({
          ...people,
          link: `<${url}|${slackEscape(row.drawingName)}>`,
        })}\n${quote}`,
      )
    }),
  )
}
