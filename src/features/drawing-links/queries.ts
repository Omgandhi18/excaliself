import { queryOptions } from "@tanstack/react-query"
import { getBacklinks } from "./server"

/** Refetched on each look: links change in drawings this tab doesn't have open. */
export const backlinksQueryOptions = (drawingId: string) =>
  queryOptions({
    queryKey: ["drawing-links", drawingId] as const,
    queryFn: () => getBacklinks({ data: drawingId }),
    staleTime: 0,
  })
