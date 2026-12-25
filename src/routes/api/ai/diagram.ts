import { createFileRoute } from "@tanstack/react-router"
import { db } from "@/db"
import { handleAiRequest } from "@/features/ai/handler"
import { diagramPrompt } from "@/features/ai/prompts"

export const Route = createFileRoute("/api/ai/diagram")({
  server: {
    handlers: {
      POST: ({ request }) => handleAiRequest(db, request, diagramPrompt),
    },
  },
})
