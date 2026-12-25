// The one place that talks to a model provider. The rest of the feature knows
// only `streamText` and `AiError`, so another provider is a change here. The
// key is read here too and goes nowhere else: not to the browser, not to a log.

import Anthropic from "@anthropic-ai/sdk"
import { env } from "@/env"

export type Prompt = {
  system: string
  messages: { role: "user" | "assistant"; content: string }[]
  /** Goes with the last message. */
  image?: { mediaType: "image/png" | "image/jpeg"; base64: string }
  /** How hard to think before answering, which costs time and money. */
  effort: "low" | "medium"
  /** Thinking included. */
  maxTokens: number
}

/** `setup`: the instance's key or model doesn't work, so an admin must look. */
export type AiErrorReason = "setup" | "busy" | "refused" | "too-long" | "failed"

export class AiError extends Error {
  constructor(
    readonly reason: AiErrorReason,
    /** The model was at work by then, so the request costs money. */
    readonly started: boolean,
  ) {
    super(reason)
  }
}

export const isAiEnabled = () => env.ANTHROPIC_API_KEY !== undefined

/** The models that take `fallbacks`; the others refuse the whole request. */
const TAKES_FALLBACKS = /^claude-(opus|fable)-5|^claude-sonnet-5-/
const FALLBACK_BETA = "server-side-fallback-2026-07-01"

function toAiError(error: unknown, started: boolean): AiError {
  if (error instanceof AiError) return error
  if (error instanceof Anthropic.APIError) {
    // Never the message or the request, which can hold what a member wrote.
    console.error(
      `[ai] ${error.name} ${error.status ?? ""} ${error.requestID ?? ""}`,
    )
    if (
      error instanceof Anthropic.AuthenticationError ||
      error instanceof Anthropic.PermissionDeniedError ||
      error instanceof Anthropic.NotFoundError
    )
      return new AiError("setup", started)
    if (error instanceof Anthropic.RateLimitError || error.status === 529)
      return new AiError("busy", started)
    return new AiError("failed", started)
  }
  console.error("[ai]", error instanceof Error ? error.name : "failed")
  return new AiError("failed", started)
}

function toMessages({ messages, image }: Prompt) {
  return messages.map(
    ({ role, content }, i): Anthropic.Beta.BetaMessageParam =>
      image && i === messages.length - 1
        ? {
            role,
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: image.mediaType,
                  data: image.base64,
                },
              },
              { type: "text", text: content },
            ],
          }
        : { role, content },
  )
}

/** The answer, piece by piece. Throws an `AiError` when there is none, or only part of one. */
export async function* streamText(
  prompt: Prompt,
  signal: AbortSignal,
): AsyncGenerator<string> {
  let started = false
  try {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY })
    const stream = client.beta.messages.stream(
      {
        model: env.AI_MODEL,
        max_tokens: prompt.maxTokens,
        output_config: { effort: prompt.effort },
        system: prompt.system,
        messages: toMessages(prompt),
        // Another model answers when this one's safety check misfires.
        ...(TAKES_FALLBACKS.test(env.AI_MODEL) && {
          betas: [FALLBACK_BETA],
          fallbacks: "default" as const,
        }),
      },
      { signal },
    )
    for await (const event of stream) {
      started = true
      if (
        event.type === "content_block_delta" &&
        event.delta.type === "text_delta"
      )
        yield event.delta.text
    }
    const { stop_reason } = await stream.finalMessage()
    if (stop_reason === "refusal") throw new AiError("refused", started)
    if (stop_reason === "max_tokens") throw new AiError("too-long", started)
  } catch (error) {
    // The member closed the dialog or the tab.
    if (signal.aborted) return
    throw toAiError(error, started)
  }
}
