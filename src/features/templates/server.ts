"use server"

import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { db } from "@/db"
import { rooms } from "@/features/collab/room-registry"
import { roomElements } from "@/features/collab/room-session"
import { MAX_NAME_LENGTH } from "@/features/drawings/list-columns"
import { authMiddleware } from "@/middleware/auth"
import { deleteTemplate, listTemplates, saveTemplate } from "./store"

export const getTemplates = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(({ context }) => listTemplates(db, context.session.user.id))

/** False when the drawing is empty, so there is nothing to save. */
export const saveAsTemplate = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      drawingId: z.string(),
      name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
    }),
  )
  .handler(async ({ data, context }) =>
    saveTemplate(
      db,
      context.session.user.id,
      data,
      // A live Room holds newer edits than the stored scene.
      await roomElements(rooms, data.drawingId),
    ),
  )

export const removeTemplate = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(({ data: id, context }) =>
    deleteTemplate(db, context.session.user.id, id),
  )
