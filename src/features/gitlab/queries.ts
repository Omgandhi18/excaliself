import { queryOptions } from "@tanstack/react-query"
import { getGitLabCard } from "./server"

/** GitLab tells nobody about a change here, so an open card asks. Not in a hidden tab. */
const REFRESH_MS = 2 * 60_000

export const gitlabCardQueryOptions = (link: string) =>
  queryOptions({
    queryKey: ["gitlab-card", link] as const,
    queryFn: () => getGitLabCard({ data: link }),
    staleTime: REFRESH_MS,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
  })
