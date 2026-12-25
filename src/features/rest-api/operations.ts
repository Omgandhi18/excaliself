// Every endpoint of the REST API. They call the functions behind the MCP
// tools, so a script and an AI client get the same access and the same rules.
// None writes the scene of a drawing that exists: only its Room or its
// creator's autosave does (ADR 0001 to 0003).

import { z } from "zod"
import { drawings, folders, PRIVATE_SPACE } from "@/db/schema"
import { userDisplayName } from "@/features/account/display-name"
import { endTrashedRooms } from "@/features/collab/room-registry"
import { insertDrawing } from "@/features/drawings/create"
import { listDrawings } from "@/features/drawings/list"
import { MAX_NAME_LENGTH } from "@/features/drawings/list-columns"
import { currentScene, findDrawing } from "@/features/drawings/read"
import { importDrawing } from "@/features/drawings/scene-import"
import { updateDrawingFields } from "@/features/drawings/update"
import { insertFolder } from "@/features/folders/create"
import { listFolders } from "@/features/folders/list"
import { folderPaths } from "@/features/folders/subtree"
import { notifyItems, notifySpaces } from "@/features/list-updates/notify"
import { LISTS_CHANGED, TRASH_CHANGED } from "@/features/list-updates/protocol"
import { pageOfDrawings, searchDrawings } from "@/features/mcp/drawings"
import { exportImage } from "@/features/mcp/export/image"
import {
  loadImageFiles,
  sceneBackgroundColor,
  storedAppState,
} from "@/features/mcp/export/scene-data"
import { toExcalidrawFile } from "@/features/mcp/export/scene-file"
import { parseImportedScene } from "@/features/mcp/scene/import"
import { mcpSpaces, resolveSpace, SpaceNameError } from "@/features/mcp/spaces"
import { moveItemToSpace } from "@/features/spaces/move-live"
import type { MoveItem } from "@/features/spaces/move-to-space"
import { restoreDrawingUnit, restoreFolderUnit } from "@/features/trash/restore"
import { purgeDeadline } from "@/features/trash/retention"
import { trashDrawingUnit, trashFolderUnit } from "@/features/trash/trash"
import { type ApiContext, ApiError, operation } from "./operation"

const MAX_PAGE = 200
const DEFAULT_PAGE = 50

const name = z.string().trim().min(1).max(MAX_NAME_LENGTH)
const spaceInput = z
  .string()
  .min(1)
  .describe(
    'A Space\'s id or name: "private", "team", or another shared Space you are in.',
  )
/** In a URL, true and false are words. */
const flag = (fallback: boolean) =>
  z
    .enum(["true", "false"])
    .default(fallback ? "true" : "false")
    .transform((value) => value === "true")

const drawingAnswer = z.object({
  id: z.string(),
  name: z.string(),
  space: z.string(),
  folderId: z.string().nullable(),
  lastEdited: z.iso.datetime(),
  url: z.url(),
})
const createdDrawing = drawingAnswer
  .omit({ lastEdited: true })
  .extend({ elements: z.number().int(), missingImages: z.number().int() })
const folderAnswer = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string().describe("The names from the top of its Space, with /."),
  space: z.string(),
  parentId: z.string().nullable(),
})
const trashedAnswer = z.object({
  id: z.string(),
  restorableUntil: z.iso
    .datetime()
    .describe("After this, it is deleted for good."),
})
const movedAnswer = z.object({ id: z.string(), space: z.string() })

const urlOf = ({ origin }: ApiContext, id: string) => `${origin}/draw/${id}`

/** The id of the Space `input` names. */
async function spaceIdOf({ db, member }: ApiContext, input: string) {
  const spaces = await mcpSpaces(db, member)
  try {
    return resolveSpace(spaces, input)
  } catch (error) {
    if (!(error instanceof SpaceNameError)) throw error
    if (error.reason === "ambiguous")
      throw new ApiError(400, "invalid_request", error.message)
    throw new ApiError(
      404,
      "space_not_found",
      error.message.replace("See list_spaces.", "See GET /api/v1/spaces."),
    )
  }
}

async function drawingOf({ db, member }: ApiContext, id: string) {
  const drawing = await findDrawing(db, member, id)
  if (!drawing)
    throw new ApiError(404, "drawing_not_found", "No drawing has that id.")
  return drawing
}

async function folderRows({ db, member }: ApiContext) {
  const rows = await listFolders(db, member)
  const paths = folderPaths(rows)
  return rows.map(({ id, name, space, parentId }) => ({
    id,
    name,
    path: paths.get(id) ?? name,
    space,
    parentId,
  }))
}

const drawingRow = (
  context: ApiContext,
  drawing: {
    id: string
    name: string
    space: string
    folderId: string | null
    updatedAt: Date
  },
) => ({
  id: drawing.id,
  name: drawing.name,
  space: drawing.space,
  folderId: drawing.folderId,
  lastEdited: drawing.updatedAt.toISOString(),
  url: urlOf(context, drawing.id),
})

/**
 * Moves an item between shared Spaces. The caller names both, so a script
 * with an old list fails instead of moving the item from somewhere else. As
 * for an AI client, nothing moves into or out of Private (ADR 0002).
 */
async function moveBetweenSpaces(
  context: ApiContext,
  item: MoveItem,
  input: { fromSpace?: string; toSpace: string; folderId: string | null },
) {
  const { db, member } = context
  if (input.fromSpace === undefined)
    throw new ApiError(
      400,
      "invalid_request",
      "fromSpace: name the Space it is in now, to confirm the move.",
    )
  const from = await spaceIdOf(context, input.fromSpace)
  const to = await spaceIdOf(context, input.toSpace)
  if (from === PRIVATE_SPACE || to === PRIVATE_SPACE)
    throw new ApiError(
      409,
      "private_space",
      "Nothing moves into or out of Private here. Move a private drawing to a shared Space in the app.",
    )
  if (from === to)
    throw new ApiError(409, "same_space", "It is already in that Space.")
  await moveItemToSpace(db, member, item, to, input.folderId, from)
  // A folder takes the trashed items inside it along.
  notifySpaces(member.id, [to], LISTS_CHANGED)
  if (item.type === "folder") notifySpaces(member.id, [to], TRASH_CHANGED)
  return { id: item.id, space: to }
}

const trasherOf = ({ member }: ApiContext) => ({
  userId: member.id,
  name: userDisplayName(member),
})

const trashedNow = (id: string) => ({
  id,
  restorableUntil: purgeDeadline(new Date()).toISOString(),
})

export const operations = [
  operation({
    method: "GET",
    path: "/spaces",
    id: "listSpaces",
    tag: "Spaces",
    summary: "List the Spaces this token can use",
    answer: z.object({
      spaces: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          shared: z.boolean(),
          permission: z.enum(["edit", "view"]),
        }),
      ),
    }),
    run: async ({ db, member }) => ({ spaces: await mcpSpaces(db, member) }),
  }),

  operation({
    method: "GET",
    path: "/folders",
    id: "listFolders",
    tag: "Folders",
    summary: "List folders",
    query: z.object({ space: spaceInput.optional() }),
    answer: z.object({ folders: z.array(folderAnswer) }),
    run: async (context, { query }) => {
      const space = query.space && (await spaceIdOf(context, query.space))
      return {
        folders: (await folderRows(context))
          .filter((folder) => !space || folder.space === space)
          .sort((a, b) => a.path.localeCompare(b.path)),
      }
    },
  }),
  operation({
    method: "POST",
    path: "/folders",
    id: "createFolder",
    tag: "Folders",
    summary: "Create a folder",
    body: z.object({
      name,
      space: spaceInput
        .default(PRIVATE_SPACE)
        .describe("Ignored with parentId: a folder takes its parent's Space."),
      parentId: z.string().optional(),
    }),
    status: 201,
    answer: folderAnswer,
    run: async (context, { body }) => {
      const { db, member } = context
      const folder = await insertFolder(db, member, {
        name: body.name,
        parentId: body.parentId ?? null,
        space: body.parentId
          ? PRIVATE_SPACE
          : await spaceIdOf(context, body.space),
      })
      notifySpaces(member.id, [folder.space], LISTS_CHANGED)
      const row = (await folderRows(context)).find(({ id }) => id === folder.id)
      return (
        row ?? {
          id: folder.id,
          name: folder.name,
          path: folder.name,
          space: folder.space,
          parentId: folder.parentId,
        }
      )
    },
  }),
  operation({
    method: "POST",
    path: "/folders/{id}/move",
    id: "moveFolder",
    tag: "Folders",
    summary: "Move a folder to another shared Space",
    description:
      "Takes everything in the folder along. Members who are only in the old Space lose access at once, and every member of the new one gets it.",
    body: z.object({
      fromSpace: spaceInput.describe("The Space it is in now."),
      toSpace: spaceInput,
      parentId: z
        .string()
        .nullable()
        .default(null)
        .describe("A folder of toSpace. Null for the top of it."),
    }),
    answer: movedAnswer,
    run: (context, { id, body }) =>
      moveBetweenSpaces(
        context,
        { type: "folder", id },
        { ...body, folderId: body.parentId },
      ),
  }),
  operation({
    method: "DELETE",
    path: "/folders/{id}",
    id: "trashFolder",
    tag: "Folders",
    summary: "Move a folder to the trash, with everything in it",
    answer: trashedAnswer.extend({
      drawings: z.number().int().describe("How many drawings went along."),
    }),
    run: async (context, { id }) => {
      const { db, member } = context
      const swept = await trashFolderUnit(db, member, id)
      await endTrashedRooms(swept, trasherOf(context))
      await notifyItems(
        db,
        folders,
        member.id,
        [id],
        LISTS_CHANGED,
        TRASH_CHANGED,
      )
      return { ...trashedNow(id), drawings: swept.length }
    },
  }),
  operation({
    method: "POST",
    path: "/folders/{id}/restore",
    id: "restoreFolder",
    tag: "Folders",
    summary: "Take a folder out of the trash",
    answer: z.object({ id: z.string(), originalParentGone: z.boolean() }),
    run: async ({ db, member }, { id }) => {
      const { originalParentGone } = await restoreFolderUnit(db, member, id)
      await notifyItems(
        db,
        folders,
        member.id,
        [id],
        LISTS_CHANGED,
        TRASH_CHANGED,
      )
      return { id, originalParentGone }
    },
  }),

  operation({
    method: "GET",
    path: "/drawings",
    id: "listDrawings",
    tag: "Drawings",
    summary: "List or search drawings",
    description:
      "The last edited come first. With q, only drawings with every word in the name or the text on the canvas, matches by name first.",
    query: z.object({
      q: z.string().trim().min(1).optional().describe("Words to look for."),
      space: spaceInput.optional(),
      folderId: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(MAX_PAGE).default(DEFAULT_PAGE),
      offset: z.coerce.number().int().min(0).default(0),
    }),
    answer: z.object({
      total: z.number().int().describe("How many match, on all pages."),
      drawings: z.array(
        drawingAnswer.extend({
          match: z
            .enum(["name", "text"])
            .optional()
            .describe("With q: where the words are."),
          snippet: z.string().optional().describe("With q: the text around."),
        }),
      ),
    }),
    run: async (context, { query }) => {
      const { db, member } = context
      const { q, folderId, limit, offset } = query
      const space = query.space && (await spaceIdOf(context, query.space))
      if (!q) {
        const page = await pageOfDrawings(db, member, {
          space: space || undefined,
          folderId,
          limit,
          offset,
        })
        return {
          total: page.total,
          drawings: page.list.map((drawing) => drawingRow(context, drawing)),
        }
      }
      const found = searchDrawings(
        await listDrawings(db, member),
        q,
        space || undefined,
      ).filter(({ drawing }) => !folderId || drawing.folderId === folderId)
      return {
        total: found.length,
        drawings: found
          .slice(offset, offset + limit)
          .map(({ drawing, match, snippet }) => ({
            ...drawingRow(context, drawing),
            match,
            ...(snippet && { snippet }),
          })),
      }
    },
  }),
  operation({
    method: "POST",
    path: "/drawings",
    id: "createDrawing",
    tag: "Drawings",
    summary: "Create a drawing, blank or from a scene",
    body: z.object({
      name,
      space: spaceInput
        .default(PRIVATE_SPACE)
        .describe("Ignored with folderId: a drawing takes its folder's Space."),
      folderId: z.string().optional(),
      scene: z
        .looseObject({ elements: z.array(z.looseObject({})) })
        .optional()
        .describe(
          "The content of an .excalidraw file. Leave it out for a blank drawing.",
        ),
    }),
    status: 201,
    answer: createdDrawing,
    run: async (context, { body }) => {
      const { db, member } = context
      const folderId = body.folderId ?? null
      const space = folderId
        ? PRIVATE_SPACE
        : await spaceIdOf(context, body.space)
      const scene = body.scene && parseImportedScene(body.scene)
      const { id, space: landed } = scene
        ? await importDrawing(db, member, {
            name: body.name,
            folderId,
            space,
            lastModified: Date.now(),
            content: scene.content,
          })
        : await insertDrawing(db, member, {
            name: body.name,
            folderId,
            space,
            elements: [],
          })
      notifySpaces(member.id, [landed], LISTS_CHANGED)
      return {
        id,
        name: body.name,
        space: landed,
        folderId,
        elements: scene?.content.elements.length ?? 0,
        missingImages: scene?.missingImages ?? 0,
        url: urlOf(context, id),
      }
    },
  }),
  operation({
    method: "GET",
    path: "/drawings/{id}",
    id: "getDrawing",
    tag: "Drawings",
    summary: "Get a drawing's details",
    answer: drawingAnswer,
    run: async (context, { id }) =>
      drawingRow(context, { ...(await drawingOf(context, id)), id }),
  }),
  operation({
    method: "GET",
    path: "/drawings/{id}/scene",
    id: "getScene",
    tag: "Drawings",
    summary: "Get a drawing as an .excalidraw file",
    description:
      "Has the edits of people who have the drawing open now. A scene can be read, not written: people change a drawing in the app, and an AI client proposes changes over MCP.",
    query: z.object({
      images: flag(true).describe("Embed the images, as base64."),
    }),
    answer: ["application/json"],
    run: async ({ db, member, origin }, { id, query }) => {
      const drawing = await drawingOf({ db, member, origin }, id)
      const { elements, stored } = await currentScene(id, drawing.data)
      const file = toExcalidrawFile({
        elements,
        appState: storedAppState(stored),
        files: query.images
          ? await loadImageFiles(db, id, elements)
          : new Map(),
        source: origin,
      })
      return new Response(file, {
        headers: { "content-type": "application/json" },
      })
    },
  }),
  operation({
    method: "GET",
    path: "/drawings/{id}/export",
    id: "exportDrawing",
    tag: "Drawings",
    summary: "Export a drawing as an image",
    query: z.object({
      format: z.enum(["png", "svg"]).default("png"),
      darkMode: flag(false),
      background: flag(true).describe("false: transparent."),
      padding: z.coerce.number().int().min(0).max(200).default(10),
      scale: z.coerce
        .number()
        .min(0.25)
        .max(4)
        .optional()
        .describe("Default 2 for PNG, 1 for SVG."),
    }),
    answer: ["image/png", "image/svg+xml"],
    run: async (context, { id, query }) => {
      const drawing = await drawingOf(context, id)
      const { elements, stored } = await currentScene(id, drawing.data)
      const image = await exportImage(
        elements,
        () => loadImageFiles(context.db, id, elements),
        {
          ...query,
          backgroundColor: sceneBackgroundColor(stored),
          scale: query.scale ?? (query.format === "png" ? 2 : 1),
        },
      )
      if (!image)
        throw new ApiError(
          409,
          "drawing_empty",
          "The drawing is empty: there is nothing to export.",
        )
      return new Response(new Uint8Array(image.data), {
        headers: { "content-type": image.mimeType },
      })
    },
  }),
  operation({
    method: "POST",
    path: "/drawings/{id}/move",
    id: "moveDrawing",
    tag: "Drawings",
    summary: "Move a drawing to a folder, or to another shared Space",
    description:
      "Within its Space, give only folderId. To another shared Space, also give fromSpace and toSpace. Members who are only in the old Space then lose access at once, and every member of the new one gets it.",
    body: z.object({
      folderId: z
        .string()
        .nullable()
        .describe("Null for the top of the Space."),
      fromSpace: spaceInput
        .optional()
        .describe("With toSpace: the Space it is in now."),
      toSpace: spaceInput.optional(),
    }),
    answer: movedAnswer,
    run: async (context, { id, body }) => {
      const { folderId, fromSpace, toSpace } = body
      if (toSpace !== undefined)
        return moveBetweenSpaces(
          context,
          { type: "drawing", id },
          { fromSpace, toSpace, folderId },
        )
      const { db, member } = context
      await updateDrawingFields(db, member, id, { folderId })
      await notifyItems(db, drawings, member.id, [id], LISTS_CHANGED)
      return { id, space: (await drawingOf(context, id)).space }
    },
  }),
  operation({
    method: "DELETE",
    path: "/drawings/{id}",
    id: "trashDrawing",
    tag: "Drawings",
    summary: "Move a drawing to the trash",
    description: "Nothing here deletes a drawing for good.",
    answer: trashedAnswer,
    run: async (context, { id }) => {
      const { db, member } = context
      await trashDrawingUnit(db, member, id)
      await endTrashedRooms([id], trasherOf(context))
      await notifyItems(
        db,
        drawings,
        member.id,
        [id],
        LISTS_CHANGED,
        TRASH_CHANGED,
      )
      return trashedNow(id)
    },
  }),
  operation({
    method: "POST",
    path: "/drawings/{id}/restore",
    id: "restoreDrawing",
    tag: "Drawings",
    summary: "Take a drawing out of the trash",
    answer: z.object({ id: z.string(), originalFolderGone: z.boolean() }),
    run: async ({ db, member }, { id }) => {
      const { originalFolderGone } = await restoreDrawingUnit(db, member, id)
      await notifyItems(
        db,
        drawings,
        member.id,
        [id],
        LISTS_CHANGED,
        TRASH_CHANGED,
      )
      return { id, originalFolderGone }
    },
  }),
]
