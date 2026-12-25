"use server"

import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { db } from "@/db"
import { authMiddleware } from "@/middleware/auth"
import { drawingsLinkingTo } from "./store"

export const getBacklinks = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(({ data: id, context }) =>
    drawingsLinkingTo(db, context.session.user.id, id),
  )
