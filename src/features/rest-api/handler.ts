// The REST API's front door: who calls, which operation, and what they get
// back when it fails. A bearer token only, never the session cookie, so
// another site can't use a member's browser to call it.

import type { z } from "zod"
import type { Db } from "@/db"
import { memberForToken } from "@/features/access-tokens/tokens"
import { DrawingTooHeavyError } from "@/features/mcp/export/time-limit"
import { SceneInputError } from "@/features/mcp/scene/skeleton"
import { readCappedBody } from "@/lib/capped-body"
import { openApiDocument } from "./openapi"
import { API_BASE, ApiError, type Method, type Operation } from "./operation"
import { operations } from "./operations"

/** A scene with a drawing's full 20 MB of images, as base64, and room for its elements. */
const MAX_BODY_BYTES = 48 * 1024 * 1024
const OPENAPI_PATH = "/openapi.json"

/** Values of the path's braces, or null when it is another path. */
function matchPath(pattern: string, path: string): { id: string } | null {
  const wanted = pattern.split("/")
  const given = path.split("/")
  if (wanted.length !== given.length) return null
  let id = ""
  for (const [i, part] of wanted.entries()) {
    // Ids need no decoding.
    if (part === "{id}") id = given[i]
    else if (part !== given[i]) return null
  }
  return { id }
}

function findOperation(method: string, path: string) {
  const matches = operations.flatMap((operation) => {
    const params = matchPath(operation.path, path)
    return params ? [{ operation, id: params.id }] : []
  })
  if (matches.length === 0)
    throw new ApiError(404, "not_found", `Nothing is at ${API_BASE}${path}.`)
  const match = matches.find(({ operation }) => operation.method === method)
  if (!match)
    throw new ApiError(
      405,
      "method_not_allowed",
      `Use ${matches.map(({ operation }) => operation.method).join(" or ")} here.`,
    )
  return match
}

function parse(schema: z.ZodType | undefined, value: unknown) {
  if (!schema) return undefined
  const parsed = schema.safeParse(value)
  if (parsed.success) return parsed.data
  throw new ApiError(
    400,
    "invalid_request",
    parsed.error.issues
      .map(({ path, message }) => `${path.join(".") || "body"}: ${message}`)
      .join("\n"),
  )
}

async function readBody(request: Request): Promise<unknown> {
  const bytes = await readCappedBody(request, MAX_BODY_BYTES)
  if (bytes === "too-large")
    throw new ApiError(
      413,
      "body_too_large",
      `The request is over ${MAX_BODY_BYTES / 1024 / 1024} MB.`,
    )
  try {
    return JSON.parse(bytes.toString("utf8"))
  } catch {
    throw new ApiError(400, "invalid_json", "The body is not valid JSON.")
  }
}

/** The engines throw plain errors, worded for whoever may see them. */
function toApiError(error: unknown): ApiError | null {
  if (error instanceof ApiError) return error
  if (error instanceof SceneInputError)
    return new ApiError(422, "invalid_scene", error.message)
  if (error instanceof DrawingTooHeavyError)
    return new ApiError(422, "drawing_too_heavy", error.message)
  if (!(error instanceof Error)) return null
  const missing = error.message.match(/^(Drawing|Folder|Space) not found$/)?.[1]
  if (missing)
    return new ApiError(
      404,
      `${missing.toLowerCase()}_not_found`,
      `${error.message}, or you can't change it.`,
    )
  if (error.message.startsWith("You can only view"))
    return new ApiError(403, "view_only", error.message)
  return null
}

const HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
}

function errorResponse({ status, code, message }: ApiError, allow?: string) {
  return Response.json(
    { error: { code, message } },
    {
      status,
      headers: {
        ...HEADERS,
        ...(status === 401 && { "www-authenticate": "Bearer" }),
        ...(allow && { allow }),
      },
    },
  )
}

const allowedAt = (path: string): Method[] =>
  operations
    .filter((operation: Operation) => matchPath(operation.path, path))
    .map(({ method }) => method)

export async function handleApiRequest(
  db: Db,
  request: Request,
  origin: string,
): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname.slice(API_BASE.length).replace(/\/$/, "")
  // Public: it says nothing that isn't in the source.
  if (path === OPENAPI_PATH && request.method === "GET")
    return Response.json(openApiDocument(origin))

  try {
    const token = request.headers
      .get("authorization")
      ?.match(/^Bearer\s+(\S+)$/i)?.[1]
    const member = token ? await memberForToken(db, token) : null
    if (!member)
      throw new ApiError(
        401,
        "unauthorized",
        "Send an access token as Authorization: Bearer <token>. Make one in Settings, under AI assistants.",
      )
    const { operation, id } = findOperation(request.method, path)
    const answer = await operation.run(
      { db, member, origin },
      {
        id,
        query: parse(
          operation.query,
          Object.fromEntries(url.searchParams),
        ) as never,
        body: parse(
          operation.body,
          operation.body && (await readBody(request)),
        ) as never,
      },
    )
    if (answer instanceof Response) {
      for (const [key, value] of Object.entries(HEADERS))
        answer.headers.set(key, value)
      return answer
    }
    return Response.json(answer, {
      status: operation.status ?? 200,
      headers: HEADERS,
    })
  } catch (error) {
    const known = toApiError(error)
    if (known)
      return errorResponse(
        known,
        known.status === 405 ? allowedAt(path).join(", ") : undefined,
      )
    console.error(`[api] ${request.method} ${path} failed`, error)
    return Response.json(
      { error: { code: "internal", message: "Something went wrong." } },
      { status: 500, headers: HEADERS },
    )
  }
}
