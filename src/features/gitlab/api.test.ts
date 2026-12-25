// @vitest-environment node
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest"
import { readGitLabCard } from "./api"

const TOKEN = "glpat-read-only"
const requests: { url: string; token: unknown }[] = []
const logged = vi.spyOn(console, "error").mockImplementation(() => {})
let gitlab: Server
let origin: string
let answer: { status: number; body?: unknown; location?: string }

const issue = {
  title: "Fix the login",
  state: "opened",
  assignees: [{ name: "Ann" }, { name: "Ben" }],
  references: { full: "group/app#12" },
  description: "secret",
}

beforeAll(async () => {
  gitlab = createServer((request, response) => {
    requests.push({
      url: request.url ?? "",
      token: request.headers["private-token"],
    })
    response.writeHead(answer.status, {
      "content-type": "application/json",
      ...(answer.location && { location: answer.location }),
    })
    response.end(JSON.stringify(answer.body ?? {}))
  })
  await new Promise<void>((resolve) => gitlab.listen(0, "127.0.0.1", resolve))
  origin = `http://127.0.0.1:${(gitlab.address() as AddressInfo).port}`
})
afterAll(() => {
  gitlab.close()
})
beforeEach(() => {
  requests.length = 0
  logged.mockClear()
  answer = { status: 200, body: issue }
})

// Each test reads an issue of its own: answers are kept for a minute.
let number = 0
const nextLink = (type = "issues") =>
  `${origin}/group/app/-/${type}/${++number}`
const read = (link: string, now?: number) =>
  readGitLabCard(link, [{ origin, token: TOKEN }], now)

test("a card has the title, state and assignees, and nothing more", async () => {
  expect(await read(nextLink())).toEqual({
    status: "ok",
    title: "Fix the login",
    state: "opened",
    draft: false,
    assignees: ["Ann", "Ben"],
    reference: "group/app#12",
  })
  expect(requests).toEqual([
    { url: `/api/v4/projects/group%2Fapp/issues/${number}`, token: TOKEN },
  ])
  answer.body = { ...issue, draft: true }
  expect(await read(nextLink("merge_requests"))).toMatchObject({ draft: true })
  expect(requests[1].url).toContain("/merge_requests/")
})

test("a host that isn't listed is never called", async () => {
  const link = nextLink()
  const others = [{ origin: "https://gitlab.com", token: TOKEN }]
  expect(await readGitLabCard(link, others)).toEqual({ status: "unknown-host" })
  expect(await readGitLabCard(link, [])).toEqual({ status: "unknown-host" })
  // The port is part of the host, and so is the scheme.
  expect(
    await readGitLabCard(link, [{ origin: "http://127.0.0.1", token: TOKEN }]),
  ).toEqual({ status: "unknown-host" })
  expect(await read("http://169.254.169.254/a/b/-/issues/1")).toEqual({
    status: "unknown-host",
  })
  expect(requests).toEqual([])
})

test("a redirect is not followed, so the token stays with its host", async () => {
  answer = { status: 302, location: `${origin}/internal` }
  expect(await read(nextLink())).toEqual({ status: "unavailable" })
  expect(requests).toHaveLength(1)
})

test("a host without a token is asked without one", async () => {
  await readGitLabCard(nextLink(), [{ origin }])
  expect(requests[0].token).toBeUndefined()
})

test("everyone shares an answer for a minute", async () => {
  const link = nextLink()
  const start = Date.now()
  await Promise.all([read(link, start), read(`${link}?from=chat`, start)])
  await read(link, start + 59_000)
  expect(requests).toHaveLength(1)
  answer.body = { ...issue, state: "closed" }
  expect(await read(link, start + 61_000)).toMatchObject({ state: "closed" })
  expect(requests).toHaveLength(2)
})

test("a failure says what it can, and the log has neither token nor project", async () => {
  answer = { status: 404 }
  expect(await read(nextLink())).toEqual({ status: "not-found" })
  answer = { status: 401 }
  expect(await read(nextLink())).toEqual({ status: "unavailable" })
  answer = { status: 200, body: { title: 7 } }
  expect(await read(nextLink())).toEqual({ status: "unavailable" })
  expect(logged).toHaveBeenCalledTimes(2)
  expect(JSON.stringify(logged.mock.calls)).not.toMatch(/glpat|group/)
})
