import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { QuietLine } from "@/components/drawing-gallery/GalleryEmpty"
import { Button } from "@/components/ui/button"
import { useMarkMentionsRead } from "@/features/comments/mutations"
import { type Mention, mentionsQueryOptions } from "@/features/comments/queries"
import { useDocumentTitle } from "@/lib/document-title"
import { formatAgo } from "@/lib/relative-time"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { PersonAvatar } from "./comments/CommentThreadCard"
import { PageTitle, PHONE_PAGE_CLASS } from "./PageTitle"

/** Who mentioned the member, newest first. Each opens its comment thread. */
export function MentionsPage() {
  const {
    data: mentions,
    isLoadingError,
    refetch,
  } = useQuery(mentionsQueryOptions())
  const markRead = useMarkMentionsRead()
  useDocumentTitle(m.mentions_title(), { chrome: true })

  return (
    <main
      className={cn("mx-auto w-full max-w-2xl px-6 py-8", PHONE_PAGE_CLASS)}
    >
      <div className="flex min-h-9 items-center justify-between gap-2 pb-4">
        <PageTitle>{m.mentions_title()}</PageTitle>
        {mentions?.some(({ unread }) => unread) && (
          <Button
            variant="outline"
            size="sm"
            disabled={markRead.isPending}
            onClick={() => markRead.mutate(undefined)}
          >
            {m.mentions_read_all()}
          </Button>
        )}
      </div>
      {isLoadingError && (
        <div className="flex flex-col items-center gap-3">
          <QuietLine>{m.mentions_load_failed()}</QuietLine>
          <Button size="sm" onClick={() => refetch()}>
            {m.mentions_retry()}
          </Button>
        </div>
      )}
      {mentions?.length === 0 && <QuietLine>{m.mentions_empty()}</QuietLine>}
      {mentions && mentions.length > 0 && (
        <ul className="divide-y divide-hairline rounded-lg border border-border bg-card">
          {mentions.map((mention) => (
            <li key={mention.commentId}>
              <MentionRow
                mention={mention}
                onOpen={() =>
                  mention.unread && markRead.mutate(mention.threadId)
                }
              />
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}

function MentionRow({
  mention,
  onOpen,
}: {
  mention: Mention
  onOpen: () => void
}) {
  return (
    <Link
      to="/draw/$id"
      params={{ id: mention.drawingId }}
      search={{ thread: mention.threadId }}
      onClick={onOpen}
      className="flex gap-3 px-4 py-3 outline-none hover:bg-accent focus-visible:bg-accent"
    >
      <PersonAvatar person={mention.author} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2 text-sm">
          <span className={cn("min-w-0", mention.unread && "font-medium")}>
            {mentionLine(mention)}
          </span>
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">
            {formatAgo(mention.createdAt)}
          </span>
        </span>
        <span className="line-clamp-2 text-sm break-words text-muted-foreground">
          {mention.excerpt}
        </span>
      </span>
      {mention.unread && (
        <span
          role="img"
          aria-label={m.mentions_unread()}
          className="mt-1.5 size-2 shrink-0 rounded-full bg-iris"
        />
      )}
    </Link>
  )
}

/** "Ada mentioned you in Roadmap", for the page and the toast. */
export const mentionLine = ({ author, drawingName }: Mention) =>
  m.mentions_line({
    name: author?.name ?? m.comments_former_member(),
    drawing: drawingName,
  })
