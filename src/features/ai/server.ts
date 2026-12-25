"use server"

import { createServerFn } from "@tanstack/react-start"
import { authMiddleware } from "@/middleware/auth"
import { isAiEnabled } from "./provider"

/** Whether the instance has a key. All the browser ever learns about it. */
export const getAiEnabled = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => isAiEnabled())
