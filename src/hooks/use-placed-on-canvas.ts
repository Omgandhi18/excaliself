// Page elements that stay on a spot of the canvas: comment pins, votes.

import type {
  AppState,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types"
import { useEffect, useLayoutEffect, useRef } from "react"

export type ScreenPoint = { left: number; top: number }

/**
 * Runs `place` before each paint of the host, and once per frame while the
 * canvas moves or its scene changes. It writes to the DOM, so a pan or a zoom
 * renders nothing.
 */
export function usePlacedOnCanvas(
  api: ExcalidrawImperativeAPI | null,
  /** False when there is nothing to place. */
  enabled: boolean,
  place: () => void,
) {
  const placeRef = useRef(place)
  placeRef.current = place
  useLayoutEffect(() => placeRef.current())
  useEffect(() => {
    if (!api || !enabled) return
    let frame = 0
    const schedule = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0
        placeRef.current()
      })
    }
    const unsubscribe = [api.onChange(schedule), api.onScrollChange(schedule)]
    return () => {
      cancelAnimationFrame(frame)
      for (const off of unsubscribe) off()
    }
  }, [api, enabled])
}

/** Puts a node on its anchor, or hides it when that is off the canvas. */
export function placePin(
  node: HTMLElement,
  { left, top }: ScreenPoint,
  { width, height }: AppState,
) {
  const visible =
    left > -40 && top > -40 && left < width + 40 && top < height + 40
  node.style.visibility = visible ? "" : "hidden"
  if (visible) node.style.transform = `translate3d(${left}px, ${top}px, 0)`
}
