// @vitest-environment node
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { and, eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest"
import type { Db } from "@/db"
import { createPreviewDb } from "@/db/preview"
import {
  commentMentions,
  drawings,
  spaceMembers,
  spaces,
  users,
} from "@/db/schema"
import { listUpdates } from "@/features/list-updates/hub"
import { announceMentions } from "./announce"
import { listMentions, mentionablePeople, readMentions } from "./mention-store"
import {
  addReply,
  createThread,
  deleteComment,
  editComment,
  listThreads,
  markRead,
} from "./store"

const settings = vi.hoisted(() => ({
  SLACK_WEBHOOK_URL: undefined as string | undefined,
  BASE_URL: undefined as string | undefined,
}))
vi.mock("@/env", () => ({ env: settings }))

const TEST_TIMEOUT = 30_000
const ORIGIN = "https://draw.example.com"
const SECRET_PATH = "/services/T000/B000/secret"
const ann = "member-ann"
const ben = "member-ben"
const cat = "member-cat"

let db: Db
let slack: Server
let slackStatus = 200
const posted: { text: string }[] = []
const notified = vi.spyOn(listUpdates, "notify")
const logged = vi.spyOn(console, "error").mockImplementation(() => {})

beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values([
    { id: ann, name: "Ann Lee", email: "ann@example.com" },
    { id: ben, name: "", email: "ben@example.com" },
    { id: cat, name: "Cat", email: "cat@example.com" },
  ])
  await db.insert(spaces).values({ id: "acme", name: "Acme", icon: "users" })
  await db.insert(spaceMembers).values([
    { spaceId: "acme", userId: ann },
    { spaceId: "acme", userId: ben, permission: "view" },
    { spaceId: "team", userId: ann },
    { spaceId: "team", userId: cat },
  ])
  const row = (id: string, name: string, space: string, createdBy: string) => ({
    id,
    name,
    space,
    createdBy,
  })
  await db
    .insert(drawings)
    .values([
      row("plan", "Secret merger", "acme", ann),
      row("roadmap", "Road <map> & co", "team", ann),
      row("own", "Own", "private", ann),
    ])
  slack = createServer((request, response) => {
    let body = ""
    request.on("data", (chunk) => {
      body += chunk
    })
    request.on("end", () => {
      expect(request.url).toBe(SECRET_PATH)
      posted.push(JSON.parse(body))
      response.writeHead(slackStatus).end("ok")
    })
  })
  await new Promise<void>((resolve) => slack.listen(0, "127.0.0.1", resolve))
}, TEST_TIMEOUT)
afterAll(() => {
  slack.close()
})
beforeEach(() => {
  posted.length = 0
  slackStatus = 200
  settings.SLACK_WEBHOOK_URL = undefined
  settings.BASE_URL = `${ORIGIN}/`
  notified.mockClear()
  logged.mockClear()
})

const comment = (body: string, drawingId = "plan", by = ann) =>
  createThread(db, by, { drawingId, anchor: { x: 0, y: 0 }, body })
const inbox = async (userId: string) =>
  (await listMentions(db, userId)).map(({ excerpt, unread }) => [
    excerpt,
    unread,
  ])
const slackOn = () => {
  const { port } = slack.address() as AddressInfo
  settings.SLACK_WEBHOOK_URL = `http://127.0.0.1:${port}${SECRET_PATH}`
}

test(
  "only members who can see the drawing can be mentioned",
  async () => {
    // Admins are in every shared space; Cat is not in this one.
    const names = (await mentionablePeople(db, ann, "plan")).map((p) => p.name)
    expect(names).toEqual(expect.arrayContaining(["ben"]))
    expect(names).not.toContain("Cat")
    expect(names).not.toContain("Ann Lee")
    expect(await mentionablePeople(db, ann, "own")).toEqual([])
    // Nothing for who can't see the drawing.
    expect(await mentionablePeople(db, cat, "plan")).toEqual([])

    await comment("@ben and @Cat and @Ann Lee, look")
    expect(await inbox(ben)).toEqual([
      ["@ben and @Cat and @Ann Lee, look", true],
    ])
    expect(await inbox(cat)).toEqual([])
    expect(await inbox(ann)).toEqual([])
    const [thread] = await listThreads(db, ann, "plan")
    expect(thread.comments[0].mentions).toEqual(["ben"])
  },
  TEST_TIMEOUT,
)

test(
  "a member who lost the drawing loses its mentions, and gets them back with it",
  async () => {
    const before = await inbox(ben)
    expect(before.length).toBeGreaterThan(0)
    const seat = and(
      eq(spaceMembers.spaceId, "acme"),
      eq(spaceMembers.userId, ben),
    )
    await db.delete(spaceMembers).where(seat)
    expect(await inbox(ben)).toEqual([])
    await db
      .insert(spaceMembers)
      .values({ spaceId: "acme", userId: ben, permission: "view" })
    await db
      .update(drawings)
      .set({ deletedAt: new Date(), trashRootId: "plan" })
      .where(eq(drawings.id, "plan"))
    expect(await inbox(ben)).toEqual([])
    await db
      .update(drawings)
      .set({ deletedAt: null, trashRootId: null })
      .where(eq(drawings.id, "plan"))
    expect(await inbox(ben)).toEqual(before)
  },
  TEST_TIMEOUT,
)

test(
  "reading the thread, or marking all, reads the mentions",
  async () => {
    await readMentions(db, ben)
    const threadId = await comment("first @ben")
    await addReply(db, ann, { threadId, body: "again @ben" })
    const other = await comment("elsewhere @ben")
    const unread = async () =>
      (await listMentions(db, ben)).filter((mention) => mention.unread).length
    expect(await unread()).toBe(3)
    await markRead(db, ben, threadId)
    expect(await unread()).toBe(1)
    await readMentions(db, ben, other)
    expect(await unread()).toBe(0)
  },
  TEST_TIMEOUT,
)

test(
  "an edit adds and drops mentions, and tells nobody twice",
  async () => {
    const threadId = await comment("hello @Cat", "roadmap")
    await announceMentions(db)
    notified.mockClear()
    const [{ comments }] = (await listThreads(db, ann, "roadmap")).filter(
      ({ id }) => id === threadId,
    )
    const { id } = comments[0]
    await editComment(db, ann, id, "hello again @Cat")
    await announceMentions(db)
    expect(notified).not.toHaveBeenCalled()
    expect(await inbox(cat)).toEqual([["hello again @Cat", true]])

    await editComment(db, ann, id, "never mind")
    expect(await inbox(cat)).toEqual([])
    await editComment(db, ann, id, "or yes @Cat")
    await announceMentions(db)
    expect(notified).toHaveBeenCalledExactlyOnceWith("mentions", { to: [cat] })
    await deleteComment(db, ann, id)
    expect(await inbox(cat)).toEqual([])
  },
  TEST_TIMEOUT,
)

test(
  "Slack gets nothing without a webhook, and each mention once with one",
  async () => {
    await comment("quiet @Cat", "roadmap")
    await announceMentions(db)
    expect(posted).toEqual([])

    slackOn()
    const threadId = await comment("see <!channel> & @Cat\nplease", "roadmap")
    await Promise.all([announceMentions(db), announceMentions(db)])
    expect(posted).toHaveLength(1)
    expect(posted[0].text).toBe(
      `Ann Lee mentioned Cat in <${ORIGIN}/draw/roadmap?thread=${threadId}|Road &lt;map&gt; &amp; co>\n> see &lt;!channel&gt; &amp; @Cat\n> please`,
    )
  },
  TEST_TIMEOUT,
)

test(
  "outside Team, Slack gets neither the drawing's name nor the comment",
  async () => {
    slackOn()
    const threadId = await comment("the numbers are bad @ben")
    await announceMentions(db)
    expect(posted).toHaveLength(1)
    expect(posted[0].text).toContain(`/draw/plan?thread=${threadId}`)
    expect(posted[0].text).not.toMatch(/merger|numbers/)
  },
  TEST_TIMEOUT,
)

test(
  "without a BASE_URL, Slack gets no link rather than a guessed one",
  async () => {
    slackOn()
    settings.BASE_URL = undefined
    await comment("look @Cat", "roadmap")
    await announceMentions(db)
    await comment("look @ben")
    await announceMentions(db)
    expect(posted.map(({ text }) => text)).toEqual([
      "Ann Lee mentioned Cat in Road &lt;map&gt; &amp; co\n> look @Cat",
      "Ann Lee mentioned ben in a comment.",
    ])
  },
  TEST_TIMEOUT,
)

test(
  "a broken webhook fails quietly and never shows its address",
  async () => {
    slackOn()
    slackStatus = 403
    await comment("one @ben")
    await announceMentions(db)
    settings.SLACK_WEBHOOK_URL = `http://127.0.0.1:1${SECRET_PATH}`
    await comment("two @ben")
    await announceMentions(db)
    expect(logged).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(logged.mock.calls)).not.toContain("secret")
    // Told once all the same: a retry could post it twice.
    const waiting = (await db.select().from(commentMentions)).filter(
      ({ announcedAt }) => announcedAt === null,
    )
    expect(waiting).toEqual([])
  },
  TEST_TIMEOUT,
)
