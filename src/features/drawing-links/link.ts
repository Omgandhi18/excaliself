// A link from an element to another drawing: the drawing's own path, in the
// element's `link`. It holds the id only, never the title: everyone who sees
// the element reads its link, also guests and members who can't see the target.

/** Ids are UUIDs; the demo's are shorter words. */
const DRAWING_PATH = /^\/draw\/([\w-]{1,64})\/?$/

/** More than anyone draws; a guest can write to a shared scene. */
const MAX_LINKED_DRAWINGS = 500

export const drawingLink = (id: string) => `/draw/${id}`

/**
 * The drawing a link goes to, or null. Takes a relative link, as this app makes
 * them, and a pasted address. With an `origin`, only addresses there count.
 */
export function linkedDrawingId(link: unknown, origin?: string): string | null {
  if (typeof link !== "string" || !link.includes("/draw/")) return null
  const base = origin ?? "http://localhost"
  let url: URL
  try {
    url = new URL(link, base)
  } catch {
    return null
  }
  if (origin && url.origin !== origin) return null
  return DRAWING_PATH.exec(url.pathname)?.[1] ?? null
}

/** Every drawing the live elements link to, once each. */
export function linkedDrawingIds(
  elements: readonly Record<string, unknown>[],
): string[] {
  const ids = new Set<string>()
  for (const { isDeleted, link } of elements) {
    const id = isDeleted ? null : linkedDrawingId(link)
    if (id) ids.add(id)
    if (ids.size === MAX_LINKED_DRAWINGS) break
  }
  return [...ids]
}
