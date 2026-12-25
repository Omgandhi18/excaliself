// Reads issues and merge requests from GitLab, on the server. A member picks
// the link, so it only chooses among the hosts the environment names: the
// request goes to that host's own address, with its own token, to a path built
// from checked parts, and a redirect is an error. No link can make the server
// call anything else.

import { z } from "zod"
import { type GitLabHost, gitlabRef } from "./link"

const TIMEOUT_MS = 5_000
/** How old a card can be: everyone who looks shares one answer. */
const FRESH_MS = 60_000
const MAX_CACHED = 500

const itemSchema = z.object({
  title: z.string(),
  state: z.string(),
  draft: z.boolean().default(false),
  assignees: z.array(z.object({ name: z.string() })).default([]),
  references: z.object({ full: z.string() }),
})

export type GitLabCard =
  | {
      status: "ok"
      title: string
      /** "opened", "closed", "merged" or "locked"; GitLab can add others. */
      state: string
      draft: boolean
      assignees: string[]
      /** "group/project#12", or "!12" for a merge request. */
      reference: string
    }
  /** The host is not one the instance may read. */
  | { status: "unknown-host" }
  /** Not there, or the token can't see it: GitLab doesn't say which. */
  | { status: "not-found" }
  | { status: "unavailable" }

const cache = new Map<string, { until: number; card: Promise<GitLabCard> }>()

/** The card for a link. Never throws. */
export function readGitLabCard(
  link: string,
  hosts: readonly GitLabHost[],
  now = Date.now(),
): Promise<GitLabCard> {
  const ref = gitlabRef(link)
  const host = hosts.find(({ origin }) => origin === ref?.origin)
  if (!ref || !host) return Promise.resolve({ status: "unknown-host" })
  const path = ref.kind === "issue" ? "issues" : "merge_requests"
  const url = `${host.origin}/api/v4/projects/${encodeURIComponent(ref.project)}/${path}/${ref.iid}`

  const known = cache.get(url)
  if (known && known.until > now) return known.card
  const card = fetchCard(url, host.token)
  // A new entry goes last, so the first is always the oldest.
  cache.delete(url)
  cache.set(url, { until: now + FRESH_MS, card })
  const oldest = cache.keys().next()
  if (cache.size > MAX_CACHED && !oldest.done) cache.delete(oldest.value)
  return card
}

async function fetchCard(url: string, token?: string): Promise<GitLabCard> {
  try {
    const response = await fetch(url, {
      headers: token ? { "PRIVATE-TOKEN": token } : {},
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (response.status === 404) return { status: "not-found" }
    if (!response.ok) {
      console.error(`[gitlab] ${new URL(url).host} answered ${response.status}`)
      return { status: "unavailable" }
    }
    const item = itemSchema.parse(await response.json())
    return {
      status: "ok",
      title: item.title,
      state: item.state,
      draft: item.draft,
      assignees: item.assignees.map(({ name }) => name),
      reference: item.references.full,
    }
  } catch (error) {
    // Only the kind: the address can name a private project.
    console.error(
      `[gitlab] ${new URL(url).host} can't be read (${error instanceof Error ? error.name : "unknown"})`,
    )
    return { status: "unavailable" }
  }
}
