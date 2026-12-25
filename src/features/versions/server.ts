"use server"

import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { db } from "@/db"
import { PRIVATE_SPACE } from "@/db/schema"
import { notifySpaces } from "@/features/list-updates/notify"
import { LISTS_CHANGED } from "@/features/list-updates/protocol"
import { authMiddleware } from "@/middleware/auth"
import { listVersions, readVersion, restoreVersionAsCopy } from "./store"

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
