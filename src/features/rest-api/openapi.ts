// The OpenAPI 3.1 description, made from the operations themselves. 3.1 takes
// JSON Schema as zod writes it.

import { z } from "zod"
import packageJson from "../../../package.json"
import { API_BASE, type Operation } from "./operation"
import { operations } from "./operations"

function schemaOf(schema: z.ZodType, io: "input" | "output") {
  const { $schema, ...rest } = z.toJSONSchema(schema, {
    io,
    unrepresentable: "any",
  })
  return rest
}

const json = (schema: unknown) => ({ "application/json": { schema } })

const errorSchema = schemaOf(
  z.object({
    error: z.object({
      code: z.string().describe("Stays the same across releases."),
      message: z.string().describe("For people. The wording can change."),
    }),
  }),
  "output",
)

function parametersOf({ path, query }: Operation) {
  const inPath = path.includes("{id}")
    ? [{ name: "id", in: "path", required: true, schema: { type: "string" } }]
    : []
  if (!query) return inPath
  const { properties = {}, required = [] } = schemaOf(query, "input")
  return [
    ...inPath,
    ...Object.entries(properties).map(([name, property]) => {
      const { description, ...schema } = property as { description?: string }
      return {
        name,
        in: "query",
        required: required.includes(name),
        ...(description && { description }),
        schema,
      }
    }),
  ]
}

const describeOperation = (operation: Operation) => ({
  operationId: operation.id,
  tags: [operation.tag],
  summary: operation.summary,
  ...(operation.description && { description: operation.description }),
  parameters: parametersOf(operation),
  ...(operation.body && {
    requestBody: {
      required: true,
      content: json(schemaOf(operation.body, "input")),
    },
  }),
  responses: {
    [operation.status ?? 200]: {
      description: "OK",
      content: Array.isArray(operation.answer)
        ? Object.fromEntries(
            operation.answer.map((type) => [
              type,
              type === "application/json" ? { schema: { type: "object" } } : {},
            ]),
          )
        : json(schemaOf(operation.answer, "output")),
    },
    "4XX": { description: "Refused", content: json(errorSchema) },
  },
})

export function openApiDocument(origin: string) {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const operation of operations) {
    paths[operation.path] ??= {}
    paths[operation.path][operation.method.toLowerCase()] =
      describeOperation(operation)
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Excaliself API",
      version: packageJson.version,
      description:
        "Spaces, folders, and drawings of this instance, as the member who made the token.",
    },
    servers: [{ url: `${origin}${API_BASE}` }],
    security: [{ accessToken: [] }],
    components: {
      securitySchemes: {
        accessToken: {
          type: "http",
          scheme: "bearer",
          description:
            "An access token from Settings, under AI assistants. It can be limited to some Spaces.",
        },
      },
    },
    paths,
  }
}
