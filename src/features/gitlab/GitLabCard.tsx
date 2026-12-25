import { useQuery } from "@tanstack/react-query"
import { CircleDot, GitMerge, UserRound } from "lucide-react"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { type GitLabRef, gitlabRef } from "./link"
import { gitlabCardQueryOptions } from "./queries"

const STATES: Record<string, { label: () => string; className: string }> = {
  opened: {
    label: m.gitlab_state_open,
    className: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-300",
  },
  merged: {
    label: m.gitlab_state_merged,
    className: "bg-iris-muted text-iris-strong",
  },
  closed: {
    label: m.gitlab_state_closed,
    className: "bg-red-600/15 text-red-700 dark:text-red-300",
  },
  locked: {
    label: m.gitlab_state_locked,
    className: "bg-muted text-muted-foreground",
  },
}

/**
 * An issue or a merge request on the canvas. The element holds the link and
 * nothing else, so what GitLab says never reaches the scene, an export, or a
 * guest.
 */
export default function GitLabCard({
  link,
  isGuest,
}: {
  link: string
  /** On a share link: nothing is asked, and the card says why. */
  isGuest: boolean
}) {
  const ref = gitlabRef(link)
  if (!ref) return null
  return isGuest ? (
    <CardFrame gitlab={ref}>
      <Note>{m.gitlab_hidden()}</Note>
    </CardFrame>
  ) : (
    <MemberCard link={link} gitlab={ref} />
  )
}

function MemberCard({ link, gitlab }: { link: string; gitlab: GitLabRef }) {
  const { data: card, isError } = useQuery(gitlabCardQueryOptions(link))
  if (card?.status !== "ok") {
    const note = card
      ? {
          hidden: m.gitlab_hidden,
          "unknown-host": m.gitlab_unknown_host,
          "not-found": m.gitlab_not_found,
          unavailable: m.gitlab_unavailable,
        }[card.status]()
      : isError
        ? m.gitlab_unavailable()
        : m.gitlab_loading()
    return (
      <CardFrame gitlab={gitlab}>
        <Note>{note}</Note>
      </CardFrame>
    )
  }
  const state = STATES[card.state]
  return (
    <CardFrame
      gitlab={gitlab}
      reference={card.reference}
      badge={
        state && (
          <span
            className={cn(
              "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
              state.className,
            )}
          >
            {card.draft && card.state === "opened"
              ? m.gitlab_state_draft()
              : state.label()}
          </span>
        )
      }
    >
      <p className="line-clamp-2 text-[15px] leading-snug font-medium break-words">
        {card.title}
      </p>
      <p className="mt-auto flex items-center gap-1.5 text-xs text-muted-foreground">
        <UserRound aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">
          {card.assignees.join(", ") || m.gitlab_unassigned()}
        </span>
      </p>
    </CardFrame>
  )
}

const Note = ({ children }: { children: ReactNode }) => (
  <p role="status" className="text-sm text-muted-foreground">
    {children}
  </p>
)

function CardFrame({
  gitlab: { kind },
  reference,
  badge,
  children,
}: {
  gitlab: GitLabRef
  reference?: string
  badge?: ReactNode
  children: ReactNode
}) {
  const Icon = kind === "issue" ? CircleDot : GitMerge
  return (
    <div className="flex size-full flex-col gap-2 overflow-hidden bg-card p-3.5 text-left font-sans text-foreground">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon aria-hidden className="size-4 shrink-0" />
        <span className="mr-auto truncate">
          {reference ??
            (kind === "issue" ? m.gitlab_issue() : m.gitlab_merge_request())}
        </span>
        {badge}
      </div>
      {children}
    </div>
  )
}
