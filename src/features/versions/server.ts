"use server"

import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { db } from "@/db"
import { PRIVATE_SPACE } from "@/db/schema"
import { rooms } from "@/features/collab/room-registry"
import { roomElements } from "@/features/collab/room-session"
import { notifySpaces } from "@/features/list-updates/notify"
import { LISTS_CHANGED } from "@/features/list-updates/protocol"
import { authMiddleware } from "@/middleware/auth"
import {
  listVersions,
  prepareRestore,
  readVersion,
  restoreVersionAsCopy,
} from "./store"

/** A drawing's history, newest first. For members who can edit the drawing. */
export const getVersions = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(({ data: drawingId, context }) =>
    listVersions(db, context.session.user.id, drawingId),
  )

export const getVersion = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(({ data: id, context }) =>
    readVersion(db, context.session.user.id, id),
  )

/** Restores a version as a new Private drawing; returns its id. */
export const copyVersion = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(async ({ data: id, context }) => {
    const userId = context.session.user.id
    const copyId = await restoreVersionAsCopy(db, userId, id)
    notifySpaces(userId, [PRIVATE_SPACE], LISTS_CHANGED)
    return copyId
  })

/**
 * Call before putting a version on the canvas: keeps the drawing as it is now
 * in its history, and brings back the version's images.
 */
export const beforeRestore = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ drawingId: z.string(), versionId: z.string() }))
  .handler(async ({ data, context }) =>
    prepareRestore(
      db,
      context.session.user.id,
      data,
      // A live Room holds newer edits than the stored scene.
      await roomElements(rooms, data.drawingId),
    ),
  )
