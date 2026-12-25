// What a scene writer stores next to the scene, so lists and links never have
// to read one.

import { linkedDrawingIds } from "@/features/drawing-links/link"
import { sceneText } from "./search"

export const sceneIndex = (elements: readonly Record<string, unknown>[]) => ({
  searchText: sceneText(elements),
  linkedIds: linkedDrawingIds(elements),
})
