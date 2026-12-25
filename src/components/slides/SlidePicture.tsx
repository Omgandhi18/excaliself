import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { useEffect, useMemo, useRef } from "react"
import {
  type SlideTheme,
  slideCanvas,
  slideSignature,
} from "@/features/slides/render"
import { cn } from "@/lib/utils"

/** A slide as a picture. The last one stays up until the next is drawn. */
export function SlidePicture({
  api,
  slideId,
  label,
  theme,
  width,
  revision,
  className,
}: {
  api: ExcalidrawImperativeAPI
  slideId: string
  label: string
  theme: SlideTheme
  /** How many pixels wide to draw it. CSS sizes it on the page. */
  width: number
  revision: number
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision says the scene changed
  const signature = useMemo(
    () => slideSignature(api, slideId),
    [api, slideId, revision],
  )

  useEffect(() => {
    // The frame is gone.
    if (!signature) return
    let cancelled = false
    slideCanvas(api, slideId, { theme, width }).then(
      (canvas) => {
        if (cancelled || !canvas) return
        canvas.className = "size-full object-contain"
        ref.current?.replaceChildren(canvas)
      },
      (error) => console.error("[slides] could not draw a slide", error),
    )
    return () => {
      cancelled = true
    }
  }, [api, slideId, theme, width, signature])

  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      className={cn("overflow-hidden", className)}
    />
  )
}
