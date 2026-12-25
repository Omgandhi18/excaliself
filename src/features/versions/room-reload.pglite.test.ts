// @vitest-environment node
import { eq } from "drizzle-orm"
import { beforeAll, expect, test } from "vitest"
import type { Db } from "@/db"
import { demoAdmin } from "@/db/demo-content"
import { createPreviewDb } from "@/db/preview"
import { drawings, drawingVersions } from "@/db/schema"
import {
  createRoomRegistry,
  joinRoom,
  leaveRoom,
  type RoomPeer,
  receiveFromPeer,
} from "@/features/collab/room-session"
import { loadRoomScene, saveRoomScene } from "@/features/collab/scene-store"
import { insertDrawing } from "@/features/drawings/create"
import { SESSION_GAP_MS } from "./limits"

const TEST_TIMEOUT = 30_000

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
}, TEST_TIMEOUT)

const rect = (id: string, version = 1) => ({
  id,
  type: "rectangle",
  version,
  versionNonce: 1,
  index: "a0",
  isDeleted: false,
})

/** One short visit through the real Room and its real queries. */
async function visit(drawingId: string, version: number) {
  const registry = createRoomRegistry(
    (id) => loadRoomScene(db, id),
    (id, elements, state) => saveRoomScene(db, id, elements, state),
  )
  const peer: RoomPeer = {
    id: `visit-${version}`,
    bufferedAmount: 0,
    send: () => {},
    publish: () => {},
    subscribe: () => {},
    close: () => {},
  }
  await joinRoom(registry, drawingId, peer, {
    userId: demoAdmin.id,
    sessionId: null,
    displayName: "Ada",
    image: null,
    canEdit: true,
    spaces: new Map([["team", "edit"]]),
  })
  await receiveFromPeer(
    registry,
    drawingId,
    peer,
    JSON.stringify({
      type: "SCENE_UPDATE",
      payload: { elements: [rect("a", version)] },
    }),
  )
  await leaveRoom(registry, drawingId, peer)
}

test(
  "short visits one after the other don't use up a drawing's history",
  async () => {
    const { id } = await insertDrawing(db, demoAdmin.id, {
      name: "Plan",
      folderId: null,
      space: "team",
      elements: [rect("a")],
    })
    // Old enough that a version would be due if none had been kept.
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000)
    await db
      .update(drawings)
      .set({ createdAt: hourAgo, updatedAt: hourAgo })
      .where(eq(drawings.id, id))
    const versions = () =>
      db
        .select({ data: drawingVersions.data })
        .from(drawingVersions)
        .where(eq(drawingVersions.drawingId, id))

    await visit(id, 2)
    // The drawing from before the break.
    expect(await versions()).toHaveLength(1)
    for (let version = 3; version < 8; version++) await visit(id, version)
    expect(await versions()).toHaveLength(1)

    // What the next Room knows: a version was kept just now.
    const { saveState } = await loadRoomScene(db, id)
    const keptAt = saveState.clock?.keptAt.getTime() ?? 0
    expect(Date.now() - keptAt).toBeLessThan(SESSION_GAP_MS)
  },
  TEST_TIMEOUT,
)
