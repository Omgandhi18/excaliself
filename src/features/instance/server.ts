"use server"

import { createServerFn } from "@tanstack/react-start"
import { count, isNull, sql } from "drizzle-orm"
import { db } from "@/db"
import {
  drawingFiles,
  drawings,
  drawingVersionFiles,
  drawingVersions,
  templateFiles,
  templates,
  users,
} from "@/db/schema"
import { adminMiddleware } from "@/middleware/admin"
import packageJson from "../../../package.json"

export const getInstanceStats = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async () => {
    // Drawing count matches what users see (trash excluded); storage is the
    // physical bytes held, trash included — scene JSON and the embedded
    // images in drawing_files, plus version history and templates. octet_length reads a stored value's size from
    // its header, so neither sum loads the scenes or images.
    const [
      [userCount],
      [drawingStats],
      [fileStats],
      [versionStats],
      [versionFileStats],
      [templateStats],
      [templateFileStats],
    ] = await Promise.all([
      db.select({ value: count() }).from(users),
      db
        .select({
          live: sql`count(*) filter (where ${isNull(drawings.deletedAt)})`.mapWith(
            Number,
          ),
          bytes: sql`coalesce(sum(octet_length(${drawings.data})), 0)`.mapWith(
            Number,
          ),
        })
        .from(drawings),
      db
        .select({
          bytes:
            sql`coalesce(sum(octet_length(${drawingFiles.bytes})), 0)`.mapWith(
              Number,
            ),
        })
        .from(drawingFiles),
      db
        .select({
          bytes:
            sql`coalesce(sum(octet_length(${drawingVersions.data})), 0)`.mapWith(
              Number,
            ),
        })
        .from(drawingVersions),
      db
        .select({
          bytes:
            sql`coalesce(sum(octet_length(${drawingVersionFiles.bytes})), 0)`.mapWith(
              Number,
            ),
        })
        .from(drawingVersionFiles),
      db
        .select({
          bytes: sql`coalesce(sum(octet_length(${templates.data})), 0)`.mapWith(
            Number,
          ),
        })
        .from(templates),
      db
        .select({
          bytes:
            sql`coalesce(sum(octet_length(${templateFiles.bytes})), 0)`.mapWith(
              Number,
            ),
        })
        .from(templateFiles),
    ])

    return {
      version: packageJson.version,
      userCount: userCount.value,
      drawingCount: drawingStats.live,
      storageBytes:
        drawingStats.bytes +
        fileStats.bytes +
        versionStats.bytes +
        versionFileStats.bytes +
        templateStats.bytes +
        templateFileStats.bytes,
    }
  })
