import { createFileRoute } from "@tanstack/react-router"
import { db } from "@/db"
import { handleAiRequest } from "@/features/ai/handler"
import { codePrompt } from "@/features/ai/prompts"

export const Route = createFileRoute("/api/ai/code")({
  server: {
    handlers: {
      POST: ({ request }) => handleAiRequest(db, request, codePrompt),
    },
  },
})
