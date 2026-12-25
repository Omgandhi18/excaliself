import { queryOptions } from "@tanstack/react-query"
import { pushed } from "@/lib/polling"
import { getCommentThreads, getMentionablePeople, getMentions } from "./server"

export type CommentThread = Awaited<
  ReturnType<typeof getCommentThreads>
>[number]

/** A drawing's threads. The lists socket's `comments` frame refetches it. */
export const commentThreadsQueryOptions = (drawingId: string) =>
  queryOptions({
    queryKey: ["comments", drawingId] as const,
    queryFn: () => getCommentThreads({ data: drawingId }),
  })

/** Who can be mentioned on a drawing. Asked when an "@" is typed. */
export const mentionablePeopleQueryOptions = (drawingId: string) =>
  queryOptions({
    queryKey: ["mentionable", drawingId] as const,
    queryFn: () => getMentionablePeople({ data: drawingId }),
    staleTime: 60_000,
  })

export type Mention = Awaited<ReturnType<typeof getMentions>>[number]

/** The member's mentions. The lists socket's `mentions` frame refetches it. */
export const mentionsQueryOptions = () =>
  queryOptions({
    queryKey: ["mentions"] as const,
    queryFn: () => getMentions(),
    ...pushed,
  })
