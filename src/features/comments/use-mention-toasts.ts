import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useEffect, useRef } from "react"
import { toast } from "sonner"
import { m } from "@/paraglide/messages"
import { mentionsQueryOptions } from "./queries"

/** Says so when a mention arrives while the app is open. Those from before don't. */
export function useMentionToasts() {
  const { data: mentions } = useQuery(mentionsQueryOptions())
  const navigate = useNavigate()
  const seen = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!mentions) return
    const before = seen.current
    seen.current = new Set(mentions.map(({ commentId }) => commentId))
    if (!before) return
    for (const mention of mentions) {
      if (!mention.unread || before.has(mention.commentId)) continue
      toast(
        m.mentions_line({
          name: mention.author?.name ?? m.comments_former_member(),
          drawing: mention.drawingName,
        }),
        {
          description: mention.excerpt,
          action: {
            label: m.drawings_open(),
            onClick: () =>
              navigate({
                to: "/draw/$id",
                params: { id: mention.drawingId },
                search: { thread: mention.threadId },
              }),
          },
        },
      )
    }
  }, [mentions, navigate])
}
