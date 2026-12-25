// What one endpoint of the REST API is. The router and the OpenAPI document
// both read it, so they can't disagree.

import type { z } from "zod"
import type { Db } from "@/db"
import type { Member } from "@/features/mcp/tools"

export const API_BASE = "/api/v1"

export type Method = "GET" | "POST" | "DELETE"

export type ApiContext = {
  db: Db
  member: Member
  /** The instance's address, for links. */
  origin: string
}

/** A refusal a caller can act on. `code` stays the same across releases. */
export class ApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 405 | 409 | 413 | 422,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

type Fields = z.ZodObject | undefined
type Parsed<T extends Fields> = T extends z.ZodObject ? z.output<T> : undefined

type Definition<Q extends Fields, B extends Fields> = {
  method: Method
  /** Under `API_BASE`. A segment in braces is a parameter. */
  path: string
  /** The OpenAPI operationId, which client generators name methods after. */
  id: string
  tag: "Spaces" | "Folders" | "Drawings"
  summary: string
  description?: string
  query?: Q
  body?: B
  /** 201 for one that makes something. */
  status?: 200 | 201
  /** The JSON answer, or the content types of one that is a file. */
  answer: z.ZodType | string[]
  run: (
    context: ApiContext,
    input: { id: string; query: Parsed<Q>; body: Parsed<B> },
  ) => Promise<unknown>
}

export type Operation = Definition<Fields, Fields>

/** Ties `run`'s input to the schemas beside it. */
export const operation = <
  Q extends Fields = undefined,
  B extends Fields = undefined,
>(
  definition: Definition<Q, B>,
) => definition as unknown as Operation
