// A link to an issue or a merge request, as GitLab writes them. "/-/" is
// GitLab's own mark in a path, so other sites don't match.

export type GitLabRef = {
  origin: string
  /** "group/project", with any subgroups. */
  project: string
  kind: "issue" | "merge_request"
  /** The number in the project. */
  iid: string
}

const PATH =
  /^\/([\w.-]+(?:\/[\w.-]+)+)\/-\/(issues|work_items|merge_requests)\/(\d{1,10})(?:\/.*)?$/

export function gitlabRef(link: string): GitLabRef | null {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password)
    return null
  const [, project, type, iid] = PATH.exec(url.pathname) ?? []
  if (!project) return null
  return {
    origin: url.origin,
    project,
    kind: type === "merge_requests" ? "merge_request" : "issue",
    iid,
  }
}

/** A GitLab the instance may read, and the token for it. Without one, public projects only. */
export type GitLabHost = { origin: string; token?: string }

/**
 * One entry of `GITLAB_TOKENS`: "gitlab.com=glpat-…", or just the host. A host
 * is HTTPS unless it says "http://". Null when it isn't a host.
 */
export function parseGitLabHost(entry: string): GitLabHost | null {
  const at = entry.indexOf("=")
  const host = (at < 0 ? entry : entry.slice(0, at)).trim()
  const token = at < 0 ? "" : entry.slice(at + 1).trim()
  try {
    const url = new URL(/^https?:\/\//.test(host) ? host : `https://${host}`)
    if (url.href !== `${url.origin}/`) return null
    return { origin: url.origin, ...(token && { token }) }
  } catch {
    return null
  }
}

/** A card's size on the canvas when it is pasted, in scene units. */
export const CARD_SIZE = { width: 380, height: 132 }
