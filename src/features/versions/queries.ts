import { queryOptions } from "@tanstack/react-query"
import { getVersion, getVersions } from "./server"

/** Refetched on each open of the history: new versions land any time. */
export const versionsQueryOptions = (drawingId: string) =>
  queryOptions({
    queryKey: ["versions", drawingId] as const,
    queryFn: () => getVersions({ data: drawingId }),
    staleTime: 0,
  })

/** A version never changes, so its scene is fetched once. */
export const versionQueryOptions = (id: string) =>
  queryOptions({
    queryKey: ["version", id] as const,
    queryFn: () => getVersion({ data: id }),
    staleTime: Number.POSITIVE_INFINITY,
  })
