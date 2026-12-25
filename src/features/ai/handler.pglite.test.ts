// @vitest-environment node
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest"
import type { Db } from "@/db"
import { demoAdmin } from "@/db/demo-content"
import { createPreviewDb } from "@/db/preview"
import { aiUsage } from "@/db/schema"
import { auth } from "@/lib/auth"
import { type FakeAnswer, startFakeAnthropic } from "./fake-anthropic"
import { handleAiRequest } from "./handler"
import { codePrompt, diagramPrompt } from "./prompts"
import { spendRequest } from "./usage"

const KEY = "sk-ant-test-key"
const settings = vi.hoisted(() => ({
  ANTHROPIC_API_KEY: "sk-ant-test-key" as string | undefined,
  AI_MODEL: "claude-opus-5-6",
  AI_REQUESTS_PER_DAY: 3,
  TRUSTED_ORIGINS: [],
}))
vi.mock("@/env", () => ({ env: settings }))
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }))

let db: Db
let api: Awaited<ReturnType<typeof startFakeAnthropic>>
const logged = vi.spyOn(console, "error").mockImplementation(() => {})

beforeAll(async () => {
  db = await createPreviewDb()
  api = await startFakeAnthropic()
  vi.stubEnv("ANTHROPIC_BASE_URL", api.url)
}, 30_000)
afterAll(() => api.stop())

beforeEach(async () => {
  await db.delete(aiUsage)
  api.requests.length = 0
  logged.mockClear()
  settings.ANTHROPIC_API_KEY = KEY
  settings.AI_MODEL = "claude-opus-5-6"
  vi.mocked(auth.api.getSession).mockResolvedValue({
    user: { id: demoAdmin.id },
  } as never)
})

const ask = (
  body: unknown = { messages: [{ role: "user", content: "A login flow" }] },
  { prompt = diagramPrompt, headers = {} } = {},
) =>
  handleAiRequest(
    db,
    new Request("http://localhost/api/ai/diagram", {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin", ...headers },
      body: JSON.stringify(body),
    }),
    prompt,
  )

/** The text and the error an answer's events add up to. */
async function read(response: Response) {
  let text = ""
  let error: string | null = null
  for (const line of (await response.text()).split("\n")) {
    if (!line.startsWith("data: {")) continue
    const event = JSON.parse(line.slice(6))
    if (event.type === "content") text += event.delta
    if (event.type === "error") error = event.error.message
  }
  return { text, error }
}

const used = async () =>
  (await db.select({ count: aiUsage.count }).from(aiUsage))[0]?.count ?? 0

const answerTo = async (answer: FakeAnswer) => {
  api.answerWith(answer)
  return read(await ask())
}

test("a diagram streams back without fences, and says how many are left", async () => {
  api.answerWith({
    chunks: ["```mer", "maid\nflowchart TD\n  A --> B", "\n```"],
  })
  const response = await ask({
    messages: [
      // Excalidraw sends the last few turns, which can start with an answer.
      { role: "assistant", content: "old" },
      { role: "user", content: "A flow" },
      { role: "assistant", content: "flowchart TD" },
      { role: "user", content: "Add a step" },
    ],
  })
  expect(response.headers.get("x-ratelimit-limit")).toBe("3")
  expect(response.headers.get("x-ratelimit-remaining")).toBe("2")
  expect(await read(response)).toEqual({
    text: "flowchart TD\n  A --> B\n",
    error: null,
  })

  const [{ headers, body }] = api.requests
  expect(headers.authorization).toBe(`Bearer ${KEY}`)
  expect(headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01")
  expect(body).toMatchObject({
    model: "claude-opus-5-6",
    stream: true,
    fallbacks: "default",
    output_config: { effort: "low" },
    messages: [{ role: "user" }, { role: "assistant" }, { role: "user" }],
  })
})

test("a wireframe goes as a picture with its text", async () => {
  api.answerWith({ chunks: ["<!DOCTYPE html>", "<html></html>"] })
  const response = await ask(
    { image: "data:image/jpeg;base64,/9j/4AAQ", text: "Sign in" },
    { prompt: codePrompt },
  )
  expect((await read(response)).text).toBe("<!DOCTYPE html><html></html>")
  expect(api.requests[0].body.messages).toEqual([
    {
      role: "user",
      content: [
        {
          type: "image",
          source: {
            type: "base64",
            media_type: "image/jpeg",
            data: "/9j/4AAQ",
          },
        },
        { type: "text", text: expect.stringContaining("Sign in") },
      ],
    },
  ])
})

test("a wireframe becomes code for the asked mobile platform only", async () => {
  const wireframe = { image: "data:image/png;base64,iVBORw0K", text: "Sign in" }
  const platforms = {
    swiftui: "SwiftUI",
    "react-native": "React Native",
    compose: "Jetpack Compose",
  }
  for (const [target, name] of Object.entries(platforms)) {
    api.requests.length = 0
    await db.delete(aiUsage)
    api.answerWith({ chunks: ["```\ncode", "\n```"] })
    const response = await ask({ ...wireframe, target }, { prompt: codePrompt })
    expect((await read(response)).text).toBe("code\n")
    const system = JSON.stringify(api.requests[0].body.system)
    expect(system).toContain(`Write ${name}`)
    expect(system).not.toContain("HTML")
  }
  const other = await ask({ ...wireframe, target: "x" }, { prompt: codePrompt })
  expect(other.status).toBe(400)
})

test("a model that doesn't take fallbacks isn't sent them", async () => {
  settings.AI_MODEL = "claude-haiku-5-5"
  await answerTo({ chunks: ["x"] })
  expect(api.requests[0].body).not.toHaveProperty("fallbacks")
  expect(api.requests[0].headers["anthropic-beta"]).toBeUndefined()
})

test("no key, no session, or another site: the model is never asked", async () => {
  settings.ANTHROPIC_API_KEY = undefined
  expect((await ask()).status).toBe(404)
  settings.ANTHROPIC_API_KEY = KEY

  vi.mocked(auth.api.getSession).mockResolvedValueOnce(null)
  expect((await ask()).status).toBe(401)
  expect(
    (await ask(undefined, { headers: { "sec-fetch-site": "same-site" } }))
      .status,
  ).toBe(403)
  for (const bad of [
    null,
    {},
    { messages: [] },
    { messages: [{ role: "system", content: "x" }] },
    { messages: [{ role: "assistant", content: "x" }] },
  ])
    expect((await ask(bad)).status).toBe(400)
  for (const image of [
    "https://example.com/a.png",
    "data:image/svg+xml;base64,PHN2Zz4=",
  ])
    expect(
      (await ask({ image, text: "" }, { prompt: codePrompt })).status,
    ).toBe(400)
  expect(api.requests).toHaveLength(0)
  expect(await used()).toBe(0)
})

test("the daily limit holds, and starts over the next day", async () => {
  for (let i = 0; i < 3; i++) await answerTo({ chunks: ["x"] })
  const refused = await ask()
  expect(refused.status).toBe(429)
  expect(refused.headers.get("x-ratelimit-remaining")).toBe("0")
  expect(await refused.text()).toContain("all 3")
  expect(api.requests).toHaveLength(3)

  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
  expect(await spendRequest(db, demoAdmin.id, 3, tomorrow)).toBe(2)
})

test("requests sent at once can't pass the limit together", async () => {
  const results = await Promise.all(
    Array.from({ length: 10 }, () => spendRequest(db, demoAdmin.id, 3)),
  )
  expect(results.filter((left) => left !== null).sort()).toEqual([0, 1, 2])
})

test("a request the service never worked on is given back", async () => {
  for (const status of [401, 429, 500, 529]) {
    expect((await answerTo({ status })).error).not.toBeNull()
    expect(await used(), String(status)).toBe(0)
  }
  vi.stubEnv("ANTHROPIC_BASE_URL", "http://127.0.0.1:1")
  expect((await answerTo({})).error).toMatch(/didn't answer/)
  vi.stubEnv("ANTHROPIC_BASE_URL", api.url)
  expect(await used()).toBe(0)
})

test("a request counts from when the model starts on it, however it ends", async () => {
  const cut = await answerTo({
    chunks: ["flowchart TD\n"],
    stopReason: "max_tokens",
  })
  expect(cut).toEqual({
    text: "flowchart TD\n",
    error: expect.stringMatching(/too much/),
  })
  expect(await used()).toBe(1)
  // Lines are passed on whole, so nothing of this one was sent.
  const nothingSent = await answerTo({
    chunks: ["flowchart TD; A --> B"],
    stopReason: "max_tokens",
  })
  expect(nothingSent.text).toBe("")
  expect(await used()).toBe(2)
  await answerTo({ stopReason: "refusal" })
  expect(await used()).toBe(3)
})

test("closing the dialog early gives nothing back", async () => {
  // Before the first line, and before anything at all.
  for (const chunks of [["flowchart"], []]) {
    api.requests.length = 0
    api.answerWith({ chunks, hang: true })
    const reader = (await ask()).body?.getReader()
    await vi.waitFor(() => expect(api.requests).toHaveLength(1))
    await reader?.cancel()
    await vi.waitFor(() => expect(api.requests[0].aborted).toBe(true))
  }
  // A refund would come right after the stream ends.
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(await used()).toBe(2)
})

test("errors are worded for members, and logs hold no key, prompt, or detail", async () => {
  expect((await answerTo({ status: 401 })).error).toMatch(/Ask an admin/)
  expect((await answerTo({ status: 404 })).error).toMatch(/Ask an admin/)
  expect((await answerTo({ status: 429 })).error).toMatch(/busy/)
  expect((await answerTo({ status: 529 })).error).toMatch(/busy/)
  expect((await answerTo({ stopReason: "refusal" })).error).toMatch(/declined/)
  const log = logged.mock.calls.flat().join(" ")
  expect(log).toContain("401")
  for (const secret of [KEY, "secret detail", "login flow"])
    expect(log).not.toContain(secret)
})

test("closing the dialog stops the model", async () => {
  api.answerWith({ chunks: ["flowchart TD\n"], hang: true })
  const response = await ask()
  const reader = response.body?.getReader()
  await reader?.read()
  await reader?.cancel()
  await vi.waitFor(() => expect(api.requests[0].aborted).toBe(true))
})
