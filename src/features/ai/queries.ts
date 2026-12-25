import { queryOptions } from "@tanstack/react-query"
import { getAiEnabled } from "./server"

/** Set by the instance's environment, so it can't change while a tab is open. */
export const aiEnabledQueryOptions = () =>
  queryOptions({
    queryKey: ["ai", "enabled"] as const,
    queryFn: () => getAiEnabled(),
    staleTime: Number.POSITIVE_INFINITY,
  })
