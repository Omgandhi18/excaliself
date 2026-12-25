// Every REST API path. One route, as features/rest-api matches paths itself:
// its table of operations is also what the OpenAPI document is made from.

import { createFileRoute } from "@tanstack/react-router"
import { db } from "@/db"
import { originOf } from "@/features/oauth/endpoints"
import { handleApiRequest } from "@/features/rest-api/handler"

const handle = ({ request }: { request: Request }) =>
  handleApiRequest(db, request, originOf(request))

export const Route = createFileRoute("/api/v1/$")({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      PUT: handle,
      PATCH: handle,
      DELETE: handle,
    },
  },
})
