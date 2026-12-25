import { createFileRoute } from "@tanstack/react-router"
import { db } from "@/db"
import { templatePreviewResponse } from "@/features/drawings/preview"
import { auth } from "@/lib/auth"

export const Route = createFileRoute("/api/templates/$id/preview")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const session = await auth.api.getSession({ headers: request.headers })
        if (!session)
          return new Response("Unauthorized", {
            status: 401,
            headers: { "cache-control": "no-store" },
          })
        return templatePreviewResponse(db, session.user.id, params.id, request)
      },
    },
  },
})
