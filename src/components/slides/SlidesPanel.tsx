// The deck: every frame of the drawing, to reorder, skip, and add speaker
// notes to. Each change is an edit of the frame, so undo takes it back.

import { CaptureUpdateAction } from "@excalidraw/excalidraw"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import {
  ArrowDownIcon,
  ArrowUpIcon,
  EyeIcon,
  EyeOffIcon,
  FileDownIcon,
  PlayIcon,
  RadioIcon,
  XIcon,
} from "lucide-react"
import { type DragEvent, type ReactNode, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { DeckFormat } from "@/features/slides/export-deck"
import type { SlideTheme } from "@/features/slides/render"
import {
  MAX_NOTES_LENGTH,
  moveSlide,
  type Slide,
  withSlideData,
} from "@/features/slides/slides"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { SlidePicture } from "./SlidePicture"

const THUMBNAIL_WIDTH = 256
/** Room for the editor's bars, and for this panel, around a slide. */
const VIEWPORT_OFFSETS = { top: 80, right: 360, bottom: 80, left: 40 }

export const slideTitle = (slide: Slide, index: number) =>
  slide.name ?? m.slides_untitled({ number: index + 1 })

export function SlidesPanel({
  api,
  slides,
  theme,
  revision,
  canEdit,
  live,
  exporting,
  onPresent,
  onExport,
  onClose,
}: {
  api: ExcalidrawImperativeAPI
  slides: Slide[]
  theme: SlideTheme
  revision: number
  canEdit: boolean
  /** Null when there is no one to present to. */
  live: { takenBy: string | null } | null
  exporting: boolean
  /** `from`: the slide to start on, if one is picked. */
  onPresent: (options: { live: boolean; from: string | null }) => void
  onExport: (format: DeckFormat) => void
  onClose: () => void
}) {
  const [picked, setPicked] = useState<string | null>(null)
  const [dragged, setDragged] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  const nothingToShow = slides.every((slide) => slide.skipped)

  const change = (
    patches: Parameters<typeof withSlideData>[1],
    captureUpdate: Parameters<
      typeof api.updateScene
    >[0]["captureUpdate"] = CaptureUpdateAction.IMMEDIATELY,
  ) =>
    api.updateScene({
      elements: withSlideData(api.getSceneElementsIncludingDeleted(), patches),
      captureUpdate,
    })
  const move = (from: number, to: number) => {
    if (from !== to) change(moveSlide(slides, from, to))
  }
  const endDrag = () => {
    setDragged(null)
    setDropAt(null)
  }
  const drop = (event: DragEvent) => {
    event.preventDefault()
    const from = slides.findIndex(({ id }) => id === dragged)
    if (from >= 0 && dropAt !== null) move(from, dropAt)
    endDrag()
  }
  const show = (slide: Slide) => {
    setPicked(slide.id)
    api.setViewport({
      target: slide.id,
      fit: "contain",
      offsets: VIEWPORT_OFFSETS,
    })
  }

  return (
    <aside
      aria-label={m.slides_title()}
      className="absolute top-16 right-3 bottom-16 z-10 flex w-80 max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-lg bg-popover shadow-lg ring-1 ring-border animate-in fade-in-0 slide-in-from-right-4 duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:slide-in-from-right-0"
    >
      <div className="flex items-center gap-1 border-b border-border px-3 py-2">
        <h2 className="flex-1 text-sm font-medium">{m.slides_title()}</h2>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={nothingToShow || exporting}
                aria-label={m.slides_export()}
                title={m.slides_export()}
              />
            }
          >
            <FileDownIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => onExport("pdf")}>
              {m.slides_export_pdf()}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onExport("pptx")}>
              {m.slides_export_pptx()}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={m.slides_close_panel()}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      <div className="flex flex-col gap-1.5 border-b border-border px-3 py-2">
        <div className="flex items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            disabled={nothingToShow}
            onClick={() => onPresent({ live: false, from: picked })}
          >
            <PlayIcon />
            {m.slides_present()}
          </Button>
          {live && (
            <Button
              size="sm"
              disabled={nothingToShow || live.takenBy !== null}
              onClick={() => onPresent({ live: true, from: picked })}
            >
              <RadioIcon />
              {m.slides_present_live()}
            </Button>
          )}
        </div>
        {live && (
          <p className="text-xs text-muted-foreground">
            {live.takenBy === null
              ? m.slides_present_live_hint()
              : m.slides_present_live_taken({ name: live.takenBy })}
          </p>
        )}
      </div>
      {slides.length === 0 ? (
        <p className="px-3 py-6 text-center text-sm text-muted-foreground">
          {canEdit ? m.slides_empty() : m.slides_empty_readonly()}
        </p>
      ) : (
        <ol
          className="min-h-0 flex-1 overflow-y-auto"
          onDragOver={(event) => {
            if (dragged !== null) event.preventDefault()
          }}
          onDrop={drop}
        >
          {slides.map((slide, index) => {
            const title = slideTitle(slide, index)
            return (
              <li
                key={slide.id}
                draggable={canEdit}
                onDragStart={(event) => {
                  // Typing in the notes selects text by dragging.
                  if (event.target !== event.currentTarget) return
                  event.dataTransfer.effectAllowed = "move"
                  event.dataTransfer.setData("text/plain", title)
                  setDragged(slide.id)
                }}
                onDragEnter={() => {
                  if (dragged !== null) setDropAt(index)
                }}
                onDragEnd={endDrag}
                className={cn(
                  "border-b border-border px-3 py-2.5",
                  slide.id === picked && "bg-accent",
                  slide.id === dragged && "opacity-40",
                  dropAt === index &&
                    slide.id !== dragged &&
                    "ring-2 ring-iris ring-inset",
                )}
              >
                <div className="flex gap-2">
                  <span className="w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                    {index + 1}
                  </span>
                  <button
                    type="button"
                    aria-label={m.slides_go_to({ name: title })}
                    aria-current={slide.id === picked}
                    onClick={() => show(slide)}
                    className={cn(
                      "h-18 w-32 shrink-0 cursor-pointer overflow-hidden rounded-md border border-border",
                      slide.skipped && "opacity-40",
                    )}
                  >
                    <SlidePicture
                      api={api}
                      slideId={slide.id}
                      label={title}
                      theme={theme}
                      width={THUMBNAIL_WIDTH}
                      revision={revision}
                      className="size-full"
                    />
                  </button>
                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div className="min-w-0 text-xs">
                      <p className="truncate font-medium" title={title}>
                        {title}
                      </p>
                      {slide.skipped && (
                        <p className="text-muted-foreground">
                          {m.slides_skipped()}
                        </p>
                      )}
                    </div>
                    {canEdit && (
                      <div className="-ml-1.5 flex">
                        <RowButton
                          label={m.slides_move_up({ name: title })}
                          disabled={index === 0}
                          onClick={() => move(index, index - 1)}
                        >
                          <ArrowUpIcon />
                        </RowButton>
                        <RowButton
                          label={m.slides_move_down({ name: title })}
                          disabled={index === slides.length - 1}
                          onClick={() => move(index, index + 1)}
                        >
                          <ArrowDownIcon />
                        </RowButton>
                        <RowButton
                          label={
                            slide.skipped
                              ? m.slides_include({ name: title })
                              : m.slides_skip({ name: title })
                          }
                          onClick={() =>
                            change(
                              new Map([
                                [slide.id, { skipped: !slide.skipped }],
                              ]),
                            )
                          }
                        >
                          {slide.skipped ? <EyeOffIcon /> : <EyeIcon />}
                        </RowButton>
                      </div>
                    )}
                  </div>
                </div>
                {canEdit && slide.id === picked && (
                  <SlideNotes
                    key={slide.id}
                    notes={slide.notes}
                    onType={(notes) =>
                      change(
                        new Map([[slide.id, { notes }]]),
                        CaptureUpdateAction.EVENTUALLY,
                      )
                    }
                    // One undo step for all that was typed.
                    onDone={(notes) => change(new Map([[slide.id, { notes }]]))}
                  />
                )}
              </li>
            )
          })}
        </ol>
      )}
    </aside>
  )
}

function RowButton({
  label,
  ...props
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      className="size-7"
      {...props}
    />
  )
}

/** Goes to the canvas as it is typed, so nothing is lost with the tab. */
function SlideNotes({
  notes,
  onType,
  onDone,
}: {
  notes: string
  onType: (notes: string) => void
  onDone: (notes: string) => void
}) {
  // While someone types, their text wins over a teammate's.
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label className="mt-2 block text-xs text-muted-foreground">
      {m.slides_notes()}
      <textarea
        value={draft ?? notes}
        maxLength={MAX_NOTES_LENGTH}
        rows={4}
        placeholder={m.slides_notes_placeholder()}
        onChange={(event) => {
          setDraft(event.target.value)
          onType(event.target.value)
        }}
        onBlur={() => {
          if (draft !== null) onDone(draft)
          setDraft(null)
        }}
        className="mt-1 block w-full resize-y rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
      />
      <span className="mt-1 block">{m.slides_notes_hint()}</span>
    </label>
  )
}
