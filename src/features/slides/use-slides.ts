import { getSceneVersion } from "@excalidraw/excalidraw"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { useEffect, useState } from "react"
import { readSlides, type Slide } from "./slides"

/** Pictures are redrawn once an edit has settled, not on every step of a drag. */
const REDRAW_DELAY_MS = 300

const NO_SLIDES: Slide[] = []

const sameSlides = (a: readonly Slide[], b: readonly Slide[]) =>
  a.length === b.length &&
  a.every(
    (slide, i) =>
      slide.id === b[i].id &&
      slide.name === b[i].name &&
      slide.skipped === b[i].skipped &&
      slide.notes === b[i].notes,
  )

/**
 * The deck as the canvas has it, edits by others included. `revision` goes up
 * after each change to the scene, for whoever draws the slides.
 */
export function useSlides(
  api: ExcalidrawImperativeAPI | null,
  enabled: boolean,
) {
  const [slides, setSlides] = useState(NO_SLIDES)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!api || !enabled) return
    let seen = ""
    let timer: ReturnType<typeof setTimeout> | undefined
    // Runs on every frame of a pan too, which changes neither.
    const read = () => {
      const version = `${getSceneVersion(api.getSceneElementsIncludingDeleted())}:${Object.keys(api.getFiles()).length}:${api.getAppState().viewBackgroundColor}`
      if (version === seen) return
      seen = version
      const next = readSlides(api.getSceneElements())
      setSlides((current) => (sameSlides(current, next) ? current : next))
      clearTimeout(timer)
      timer = setTimeout(() => setRevision((n) => n + 1), REDRAW_DELAY_MS)
    }
    read()
    const unsubscribe = api.onChange(read)
    return () => {
      unsubscribe()
      clearTimeout(timer)
    }
  }, [api, enabled])

  return { slides: enabled ? slides : NO_SLIDES, revision }
}
