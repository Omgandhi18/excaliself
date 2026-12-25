"use server"

import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { db } from "@/db"
import { env } from "@/env"
import { isTeamMember } from "@/features/spaces/access"
import { authMiddleware } from "@/middleware/auth"
import { readGitLabCard } from "./api"

const MAX_LINK_LENGTH = 2_000

/**
 * What a card shows. Every reader borrows the instance's token, so only Team
 * members, the instance's own people, get an answer: not guests, and not a
 * member who is only in other shared spaces.
 */
export const getGitLabCard = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.string().max(MAX_LINK_LENGTH))
  .handler(async ({ data: link, context }) => {
    if (!(await isTeamMember(db, context.session.user.id)))
      return { status: "hidden" as const }
    return readGitLabCard(link, env.GITLAB_TOKENS ?? [])
  })
