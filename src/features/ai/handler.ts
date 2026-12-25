// Both AI routes: who may ask, how often, and the answer as it comes. For
// signed-in members only; a guest on a Share link has no way in.

import type { Db } from "@/db"
import { env } from "@/env"
import { auth } from "@/lib/auth"
import { readCappedBody } from "@/lib/capped-body"
import { fromOwnOrigin } from "@/lib/same-origin"
import { m } from "@/paraglide/messages"
import { MAX_AI_BODY_BYTES } from "./prompts"
import {
  AiError,
  type AiErrorReason,
  isAiEnabled,
  type Prompt,
  streamText,
} from "./provider"
import { eventStream, withoutFences } from "./stream"
import { refundRequest, spendRequest } from "./usage"

const ERROR_MESSAGES: Record<AiErrorReason, () => string> = {
  setup: m.ai_error_setup,
  busy: m.ai_error_busy,
  refused: m.ai_error_refused,
  "too-long": m.ai_error_too_long,
  failed: m.ai_error_failed,
}

function parseJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString("utf8"))
  } catch {
    return null
  }
}

export async function handleAiRequest(
  db: Db,
  request: Request,
  toPrompt: (body: unknown) => Prompt | null,
): Promise<Response> {
  if (!isAiEnabled()) return new Response("Not Found", { status: 404 })
  if (!fromOwnOrigin(request)) return new Response("Forbidden", { status: 403 })
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session) return new Response("Unauthorized", { status: 401 })
  const userId = session.user.id

  const body = await readCappedBody(request, MAX_AI_BODY_BYTES)
  if (body === "too-large")
    return new Response(m.ai_error_too_long(), { status: 413 })
  const prompt = toPrompt(parseJson(body))
  if (!prompt) return new Response(m.ai_error_failed(), { status: 400 })

  const limit = env.AI_REQUESTS_PER_DAY
  const remaining = await spendRequest(db, userId, limit)
  // The names Excalidraw's dialog reads, to show how many are left.
  const headers = {
    "x-ratelimit-limit": String(limit),
    "x-ratelimit-remaining": String(remaining ?? 0),
  }
  if (remaining === null)
    return new Response(m.ai_error_daily_limit({ count: limit }), {
      status: 429,
      headers,
    })

  const abort = new AbortController()
  return new Response(
    eventStream({
      chunks: withoutFences(streamText(prompt, abort.signal)),
      describe: (error) =>
        ERROR_MESSAGES[error instanceof AiError ? error.reason : "failed"](),
      // Only what the service never worked on. A member who closes the dialog
      // or asks for too much has used the model all the same.
      onError: async (error) => {
        if (error instanceof AiError && !error.started)
          await refundRequest(db, userId)
      },
      onCancel: () => abort.abort(),
    }),
    {
      headers: {
        ...headers,
        "content-type": "text/event-stream",
        "cache-control": "no-store, no-transform",
        // nginx would hold the answer back until it is complete.
        "x-accel-buffering": "no",
      },
    },
  )
}
