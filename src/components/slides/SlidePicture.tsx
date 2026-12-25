import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  type SlideTheme,
  slideCanvas,
  slideSignature,
} from "@/features/slides/render"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

/**
 * A slide as a picture. The last one stays up until the next is drawn, or can't
 * be: then a message takes its place, so nobody takes it for the new one.
 */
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

  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    const fail = () => {
      if (cancelled) return
      ref.current?.replaceChildren()
      setFailed(true)
    }
    // The frame is gone, or hasn't reached this canvas.
    if (!signature) {
      fail()
      return
    }
    slideCanvas(api, slideId, { theme, width }).then(
      (canvas) => {
        if (!canvas) return fail()
        if (cancelled) return
        canvas.className = "size-full object-contain"
        ref.current?.replaceChildren(canvas)
        setFailed(false)
      },
      (error) => {
        console.error("[slides] could not draw a slide", error)
        fail()
      },
    )
    return () => {
      cancelled = true
    }
  }, [api, slideId, theme, width, signature])

  return (
    <div className={cn("relative overflow-hidden", className)}>
      <div ref={ref} role="img" aria-label={label} className="size-full" />
      {failed && (
        <p
          role="status"
          className="absolute inset-0 flex items-center justify-center p-2 text-center text-sm opacity-70"
        >
          {m.slides_unavailable()}
        </p>
      )}
    </div>
  )
}
