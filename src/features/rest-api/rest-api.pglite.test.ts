// @vitest-environment node
import { eq } from "drizzle-orm"
import { beforeAll, expect, test, vi } from "vitest"
import type { z } from "zod"
import type { Db } from "@/db"
import { createPreviewDb } from "@/db/preview"
import { drawings, spaceMembers, spaces, users } from "@/db/schema"
import { createAccessToken } from "@/features/access-tokens/tokens"
import { rooms } from "@/features/collab/room-registry"
import { joinRoom } from "@/features/collab/room-session"
import * as mcpSpaces from "@/features/mcp/spaces"
import { handleApiRequest } from "./handler"
import { operations } from "./operations"

vi.mock("@/db", () => ({ db: undefined }))
vi.mock("@/features/mcp/spaces", { spy: true })

const origin = "http://localhost"
const member = { id: "api-member", email: "m@example.com", name: "M" }
let db: Db
/** Everything the member has; only Design; view-only in Ops. */
let token: string
let designToken: string

beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values(member)
  await db.insert(spaces).values([
    { id: "design", name: "Design" },
    { id: "ops", name: "Ops" },
    { id: "hidden", name: "Hidden" },
  ])
  await db.insert(spaceMembers).values([
    { spaceId: "team", userId: member.id },
    { spaceId: "design", userId: member.id },
    { spaceId: "ops", userId: member.id, permission: "view" },
  ])
  const make = async (spaceIds: string[] | null) =>
    (await createAccessToken(db, member.id, { name: "script", spaceIds })).token
  token = await make(null)
  designToken = await make(["design"])
}, 30_000)

const send = (
  method: string,
  path: string,
  body?: unknown,
  bearer: string | null = token,
) =>
  handleApiRequest(
    db,
    new Request(`${origin}/api/v1${path}`, {
      method,
      headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
      body:
        body === undefined || typeof body === "string"
          ? body
          : JSON.stringify(body),
    }),
    origin,
  )

/** Sends it, and holds the answer to what the OpenAPI document promises. */
async function call(id: string, path: string, body?: unknown, bearer = token) {
  const operation = operations.find((operation) => operation.id === id)
  if (!operation) throw new Error(`No operation ${id}`)
  const response = await send(operation.method, path, body, bearer)
  const answer = await response.json()
  expect(response.status, JSON.stringify(answer)).toBe(operation.status ?? 200)
  const schema = operation.answer as z.ZodObject
  expect(schema.strict().parse(answer)).toEqual(answer)
  return answer
}

async function refused(response: Promise<Response>) {
  const { status, headers } = await response
  const { error } = await (await response).json()
  return { status, code: error.code as string, headers }
}

const rect = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: "rectangle",
  x: 0,
  y: 0,
  width: 100,
  height: 50,
  ...extra,
})
const label = (text: string) => ({
  ...rect("label"),
  type: "text",
  text,
  originalText: text,
  fontSize: 20,
  fontFamily: 5,
})

test("only a live access token gets in, never a cookie", async () => {
  for (const bearer of [null, "exs_made-up", "nonsense"]) {
    const { status, code, headers } = await refused(
      send("GET", "/spaces", undefined, bearer),
    )
    expect([status, code]).toEqual([401, "unauthorized"])
    expect(headers.get("www-authenticate")).toBe("Bearer")
  }
  const withCookie = handleApiRequest(
    db,
    new Request(`${origin}/api/v1/spaces`, {
      headers: { cookie: "better-auth.session_token=x" },
    }),
    origin,
  )
  expect((await withCookie).status).toBe(401)
})

test("a drawing goes from a scene to a folder, an export, the trash, and back", async () => {
  const folder = await call("createFolder", "/folders", {
    name: "Plans",
    space: "Design",
  })
  expect(folder).toMatchObject({ path: "Plans", space: "design" })

  const created = await call("createDrawing", "/drawings", {
    name: "Roadmap",
    space: "design",
    scene: { type: "excalidraw", elements: [rect("a"), label("launch day")] },
  })
  expect(created).toMatchObject({ space: "design", elements: 2 })
  const { id } = created

  expect(await call("getDrawing", `/drawings/${id}`)).toMatchObject({
    name: "Roadmap",
    url: `${origin}/draw/${id}`,
  })
  await call("moveDrawing", `/drawings/${id}/move`, { folderId: folder.id })
  const listed = await call("listDrawings", `/drawings?folderId=${folder.id}`)
  expect(listed.total).toBe(1)
  const found = await call("listDrawings", "/drawings?q=launch&space=design")
  expect(found.drawings).toMatchObject([{ id, match: "text" }])

  const scene = await (await send("GET", `/drawings/${id}/scene`)).json()
  expect(scene.type).toBe("excalidraw")
  expect(scene.elements).toHaveLength(2)

  const png = await send("GET", `/drawings/${id}/export?scale=1`)
  expect(png.headers.get("content-type")).toBe("image/png")
  expect(
    Buffer.from(await png.arrayBuffer())
      .subarray(1, 4)
      .toString(),
  ).toBe("PNG")
  const svg = await send("GET", `/drawings/${id}/export?format=svg`)
  expect(await svg.text()).toContain("<svg")

  await call("trashDrawing", `/drawings/${id}`)
  expect((await send("GET", `/drawings/${id}`)).status).toBe(404)
  await call("restoreDrawing", `/drawings/${id}/restore`)
  expect((await send("GET", `/drawings/${id}`)).status).toBe(200)

  const swept = await call("trashFolder", `/folders/${folder.id}`)
  expect(swept.drawings).toBe(1)
  await call("restoreFolder", `/folders/${folder.id}/restore`)
}, 30_000)

test("a blank drawing can be made, and pages add up", async () => {
  for (const name of ["Page one", "Page two", "Page three"])
    await call("createDrawing", "/drawings", { name })
  const first = await call("listDrawings", "/drawings?space=private&limit=2")
  const rest = await call(
    "listDrawings",
    "/drawings?space=private&limit=2&offset=2",
  )
  expect(first.total).toBe(3)
  expect(
    [...first.drawings, ...rest.drawings].map((drawing) => drawing.name),
  ).toEqual(["Page three", "Page two", "Page one"])
})

test("the scene has edits from a live Room that aren't stored yet", async () => {
  const { id } = await call("createDrawing", "/drawings", {
    name: "Live",
    space: "team",
  })
  rooms.loadScene = async () => ({
    elements: [{ ...rect("unsaved"), version: 1, versionNonce: 1 }],
    saveState: { envelope: {}, fileIds: null, sweptAt: 0 },
    access: null,
    readable: true,
  })
  await joinRoom(
    rooms,
    id,
    {
      id: "peer",
      bufferedAmount: 0,
      send: () => {},
      publish: () => {},
      subscribe: () => {},
      close: () => {},
    },
    {
      userId: member.id,
      sessionId: null,
      displayName: "M",
      image: null,
      canEdit: true,
      spaces: new Map(),
    },
  )
  const scene = await (await send("GET", `/drawings/${id}/scene`)).json()
  expect(scene.elements.map((e: { id: string }) => e.id)).toEqual(["unsaved"])
  rooms.rooms.clear()
})

test("a move between shared Spaces names both, and never touches Private", async () => {
  const { id } = await call("createDrawing", "/drawings", {
    name: "Mover",
    space: "team",
  })
  const move = (body: object) =>
    send("POST", `/drawings/${id}/move`, { folderId: null, ...body })

  expect(await refused(move({ toSpace: "design" }))).toMatchObject({
    status: 400,
  })
  // An old list: it is not in Design.
  expect(
    await refused(move({ fromSpace: "design", toSpace: "team" })),
  ).toMatchObject({ status: 404 })
  for (const ends of [
    { fromSpace: "team", toSpace: "private" },
    { fromSpace: "private", toSpace: "team" },
  ])
    expect(await refused(move(ends))).toMatchObject({
      status: 409,
      code: "private_space",
    })
  expect(
    await refused(move({ fromSpace: "team", toSpace: "ops" })),
  ).toMatchObject({ status: 403, code: "view_only" })

  expect(
    await call("moveDrawing", `/drawings/${id}/move`, {
      folderId: null,
      fromSpace: "team",
      toSpace: "Design",
    }),
  ).toEqual({ id, space: "design" })

  const folder = await call("createFolder", "/folders", {
    name: "Movers",
    space: "design",
  })
  expect(
    await call("moveFolder", `/folders/${folder.id}/move`, {
      fromSpace: "design",
      toSpace: "team",
    }),
  ).toEqual({ id: folder.id, space: "team" })
})

test("a token limited to some Spaces finds and changes nothing outside them", async () => {
  const { id } = await call("createDrawing", "/drawings", { name: "Private" })
  const { spaces } = await call("listSpaces", "/spaces", undefined, designToken)
  expect(spaces.map((space: { id: string }) => space.id)).toEqual(["design"])
  const as = (method: string, path: string, body?: unknown) =>
    refused(send(method, path, body, designToken))
  expect((await as("GET", `/drawings/${id}`)).status).toBe(404)
  expect((await as("GET", `/drawings/${id}/scene`)).status).toBe(404)
  expect((await as("DELETE", `/drawings/${id}`)).status).toBe(404)
  // Private is the default, and not theirs.
  expect(await as("POST", "/drawings", { name: "X" })).toMatchObject({
    status: 404,
    code: "space_not_found",
  })
  const all = await call("listDrawings", "/drawings", undefined, designToken)
  expect(
    all.drawings.every((d: { space: string }) => d.space === "design"),
  ).toBe(true)
})

test("what others can see stays hidden, and what one can only view stays as it is", async () => {
  await db.insert(drawings).values(
    ["ops", "hidden"].map((space) => ({
      id: `in-${space}`,
      name: "Theirs",
      data: '{"elements":[]}',
      space,
      createdBy: "demo-admin",
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  )
  expect((await send("GET", "/drawings/in-ops")).status).toBe(200)
  expect((await send("DELETE", "/drawings/in-ops")).status).toBe(404)
  expect(
    await refused(send("POST", "/drawings", { name: "X", space: "ops" })),
  ).toMatchObject({ status: 403, code: "view_only" })
  expect((await send("GET", "/drawings/in-hidden")).status).toBe(404)
  const [row] = await db
    .select({ deletedAt: drawings.deletedAt })
    .from(drawings)
    .where(eq(drawings.id, "in-ops"))
  expect(row.deletedAt).toBeNull()
})

test("a bad request says what is wrong", async () => {
  const cases: [Promise<Response>, number, string][] = [
    [send("GET", "/nope"), 404, "not_found"],
    [send("GET", "/drawings?limit=0"), 400, "invalid_request"],
    [send("POST", "/drawings", "{"), 400, "invalid_json"],
    [send("POST", "/drawings", { name: " " }), 400, "invalid_request"],
    [
      send("POST", "/drawings", {
        name: "Bad",
        scene: { elements: [{ type: "rectangle" }] },
      }),
      422,
      "invalid_scene",
    ],
    [
      send("POST", "/drawings", { name: "X", folderId: "gone" }),
      404,
      "folder_not_found",
    ],
  ]
  for (const [response, status, code] of cases)
    expect(await refused(response)).toMatchObject({ status, code })

  // No way to write a scene.
  const put = await refused(send("PUT", "/drawings/x/scene", {}))
  expect(put.status).toBe(405)
  expect(put.headers.get("allow")).toBe("GET")
})

test("the OpenAPI document is public and has every operation", async () => {
  const document = await (
    await send("GET", "/openapi.json", undefined, null)
  ).json()
  expect(document.openapi).toBe("3.1.0")
  expect(document.servers).toEqual([{ url: `${origin}/api/v1` }])
  const ids = Object.values(document.paths).flatMap((path) =>
    Object.values(path as Record<string, { operationId: string }>).map(
      ({ operationId }) => operationId,
    ),
  )
  expect(ids.sort()).toEqual(operations.map(({ id }) => id).sort())
  const list = document.paths["/drawings"].get
  expect(
    list.parameters.map((parameter: { name: string }) => parameter.name),
  ).toEqual(["q", "space", "folderId", "limit", "offset"])
  expect(list.parameters[3]).toMatchObject({
    required: false,
    schema: { type: "integer", maximum: 200, default: 50 },
  })
})

test("a database that fails is an error of ours, and keeps its words to itself", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {})
  vi.mocked(mcpSpaces.mcpSpaces).mockRejectedValueOnce(
    new Error('Failed query: select "id" from "spaces" params: secret'),
  )
  const response = await send("GET", "/folders?space=design")
  expect(response.status).toBe(500)
  expect(await response.json()).toEqual({
    error: { code: "internal", message: "Something went wrong." },
  })
  logged.mockRestore()
})

test("a name that two Spaces share is not a Space that's missing", async () => {
  await db.insert(spaces).values([
    { id: "twin-1", name: "Twin" },
    { id: "twin-2", name: "twin" },
  ])
  await db.insert(spaceMembers).values([
    { spaceId: "twin-1", userId: member.id },
    { spaceId: "twin-2", userId: member.id },
  ])
  const response = await send("GET", "/folders?space=Twin")
  expect(response.status).toBe(400)
  const { error } = await response.json()
  expect(error).toMatchObject({ code: "invalid_request" })
  expect(error.message).toMatch(/twin-1/)
  expect(error.message).toMatch(/twin-2/)
})

test("an export that takes too long says why", async () => {
  await db.insert(drawings).values({
    id: "heavy",
    name: "Heavy",
    createdBy: member.id,
    data: JSON.stringify({
      elements: [
        {
          id: "huge",
          type: "rectangle",
          width: 1e12,
          height: 1e12,
          fillStyle: "hachure",
          backgroundColor: "#ffc9c9",
        },
      ],
    }),
  })
  const response = await send("GET", "/drawings/heavy/export?format=svg")
  expect(response.status).toBe(422)
  expect((await response.json()).error.code).toBe("drawing_too_heavy")
}, 30_000)
