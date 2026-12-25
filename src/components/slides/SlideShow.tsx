// One slide over the whole screen: for the person presenting, with the keys
// and buttons to move, and for those watching along, without them.

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MaximizeIcon,
  NotebookTextIcon,
  XIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import type { SlideTheme } from "@/features/slides/render"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { SlidePicture } from "./SlidePicture"

/** The controls and the cursor leave the slide alone after this long. */
const IDLE_MS = 2500

const NEXT_KEYS = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"]
const PREVIOUS_KEYS = ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"]

export type SlideShowControls = {
  index: number
  count: number
  notes: string
  onGo: (index: number) => void
}

export function SlideShow({
  api,
  slideId,
  title,
  theme,
  revision,
  status,
  message,
  controls,
  onExit,
}: {
  api: ExcalidrawImperativeAPI
  slideId: string
  title: string
  theme: SlideTheme
  revision: number
  /** Who presents, or that this is live. */
  status?: ReactNode
  /** Shown over the slide, such as when the presentation ended. */
  message?: string
  /** Absent for someone who watches: the presenter turns the slides. */
  controls?: SlideShowControls
  onExit: () => void
}) {
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const [notesOpen, setNotesOpen] = useState(false)
  const [idle, setIdle] = useState(false)
  const width = useScreenWidth()
  const isPresenter = controls !== undefined
  const onExitRef = useRef(onExit)
  onExitRef.current = onExit

  // A presenter's own click opened this, so the browser lets it go full
  // screen. Where it can't (an iPhone), the show fills the window.
  useEffect(() => {
    if (!stage) return
    if (isPresenter) void stage.requestFullscreen?.().catch(() => {})
    // The browser takes Esc for itself in full screen, so no key arrives.
    const onChange = () => {
      if (document.fullscreenElement === null) onExitRef.current()
    }
    document.addEventListener("fullscreenchange", onChange)
    return () => {
      document.removeEventListener("fullscreenchange", onChange)
      if (document.fullscreenElement === stage) void document.exitFullscreen()
    }
  }, [stage, isPresenter])

  useEffect(() => {
    if (!stage) return
    let timer: ReturnType<typeof setTimeout>
    const wake = () => {
      setIdle(false)
      clearTimeout(timer)
      timer = setTimeout(() => setIdle(true), IDLE_MS)
    }
    wake()
    stage.addEventListener("pointermove", wake)
    stage.addEventListener("focusin", wake)
    return () => {
      clearTimeout(timer)
      stage.removeEventListener("pointermove", wake)
      stage.removeEventListener("focusin", wake)
    }
  }, [stage])

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!controls || event.metaKey || event.ctrlKey || event.altKey) return
    const { index, count, onGo } = controls
    // A focused button keeps the keys that press it.
    const onButton = event.target instanceof HTMLButtonElement
    if (onButton && (event.key === " " || event.key === "Enter")) return
    if (NEXT_KEYS.includes(event.key)) onGo(index + 1)
    else if (PREVIOUS_KEYS.includes(event.key)) onGo(index - 1)
    else if (event.key === "Home") onGo(0)
    else if (event.key === "End") onGo(count - 1)
    else if (event.key.toLowerCase() === "n") setNotesOpen((open) => !open)
    else return
    event.preventDefault()
  }

  const chrome = cn(
    "transition-opacity duration-200 focus-within:opacity-100",
    idle && !message && "opacity-0",
  )

  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) onExit()
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Popup
          ref={setStage}
          initialFocus={() => stage}
          tabIndex={-1}
          onKeyDown={onKeyDown}
          className={cn(
            "fixed inset-0 z-50 flex flex-col bg-black text-white outline-none",
            idle && "cursor-none",
          )}
        >
          <DialogPrimitive.Title className="sr-only">
            {title}
          </DialogPrimitive.Title>
          {/* The keys do the same, so this needs no name of its own. */}
          <div
            className="min-h-0 flex-1"
            onClick={() => controls?.onGo(controls.index + 1)}
          >
            <SlidePicture
              api={api}
              slideId={slideId}
              label={title}
              theme={theme}
              width={width}
              revision={revision}
              className="size-full"
            />
          </div>

          {(status || message) && (
            <p
              role="status"
              className={cn(
                chrome,
                "absolute top-4 left-4 flex items-center gap-2 rounded-full bg-black/70 px-3 py-1.5 text-sm",
              )}
            >
              {message ?? status}
            </p>
          )}

          {controls && notesOpen && (
            <aside
              aria-label={m.slides_notes()}
              className="max-h-[35%] shrink-0 overflow-y-auto border-t border-white/15 bg-neutral-900 px-6 py-4 pr-64 text-lg leading-relaxed whitespace-pre-wrap"
            >
              {controls.notes || (
                <span className="text-white/50">{m.slides_no_notes()}</span>
              )}
            </aside>
          )}

          <div
            className={cn(
              chrome,
              "absolute right-4 bottom-4 flex items-center gap-1 rounded-full bg-black/70 p-1",
            )}
          >
            {controls && (
              <>
                <ShowButton
                  label={m.slides_previous()}
                  disabled={controls.index === 0}
                  onClick={() => controls.onGo(controls.index - 1)}
                >
                  <ChevronLeftIcon />
                </ShowButton>
                <span
                  aria-live="polite"
                  className="px-1 text-sm whitespace-nowrap tabular-nums"
                >
                  {m.slides_position({
                    current: controls.index + 1,
                    total: controls.count,
                  })}
                </span>
                <ShowButton
                  label={m.slides_next()}
                  disabled={controls.index === controls.count - 1}
                  onClick={() => controls.onGo(controls.index + 1)}
                >
                  <ChevronRightIcon />
                </ShowButton>
                <ShowButton
                  label={m.slides_notes()}
                  pressed={notesOpen}
                  onClick={() => setNotesOpen((open) => !open)}
                >
                  <NotebookTextIcon />
                </ShowButton>
              </>
            )}
            {!controls && (
              <ShowButton
                label={m.slides_fullscreen()}
                onClick={() =>
                  void stage?.requestFullscreen?.().catch(() => {})
                }
              >
                <MaximizeIcon />
              </ShowButton>
            )}
            <ShowButton label={m.slides_exit()} onClick={onExit}>
              <XIcon />
            </ShowButton>
          </div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function ShowButton({
  label,
  pressed,
  ...props
}: {
  label: string
  pressed?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className="flex size-9 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white disabled:cursor-default disabled:opacity-30 aria-pressed:bg-white/20 [&_svg]:size-5"
      {...props}
    />
  )
}

const screenWidth = () =>
  Math.round(window.innerWidth * window.devicePixelRatio)

/** In real pixels, so a slide is as sharp as the screen. */
function useScreenWidth() {
  const [width, setWidth] = useState(screenWidth)
  useEffect(() => {
    const onResize = () => setWidth(screenWidth())
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])
  return width
}
