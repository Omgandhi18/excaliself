// Everything about slides on one canvas, a member's or a guest's: the panel,
// presenting, and watching someone who presents to the Room.

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { RadioIcon, XIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import type { useRoom } from "@/features/collab/use-room"
import { type DeckFormat, exportDeck } from "@/features/slides/export-deck"
import type { SlideTheme } from "@/features/slides/render"
import type { Slide } from "@/features/slides/slides"
import { useSlides } from "@/features/slides/use-slides"
import { m } from "@/paraglide/messages"
import { SlideShow } from "./SlideShow"
import { SlidesPanel, slideTitle } from "./SlidesPanel"

type Room = Pick<
  ReturnType<typeof useRoom>,
  "self" | "others" | "presentation" | "present" | "imagesLoaded"
>

/** The open show. `slideId` and `index` are where it is; the frame may go. */
type Show =
  | { kind: "present"; live: boolean; slideId: string; index: number }
  | { kind: "watch"; name: string; slideId: string }

export function Presentations({
  excalidrawAPI: api,
  room,
  drawingName,
  theme,
  canEdit,
  panelOpen,
  onPanelOpenChange,
}: {
  excalidrawAPI: ExcalidrawImperativeAPI | null
  room: Room
  drawingName: string
  theme: SlideTheme
  canEdit: boolean
  panelOpen: boolean
  onPanelOpenChange: (open: boolean) => void
}) {
  const [show, setShow] = useState<Show | null>(null)
  const [exporting, setExporting] = useState(false)
  /** The presentation whose invitation was closed. */
  const [dismissed, setDismissed] = useState<string | null>(null)
  const { slides, revision } = useSlides(api, panelOpen || show !== null)
  const deck = slides.filter((slide) => !slide.skipped)

  const { presentation, present, self } = room
  const presenter = room.others.find(
    ({ connectionId }) => connectionId === presentation?.connectionId,
  )

  const presentedId =
    show?.kind === "present" && show.live ? show.slideId : null
  useEffect(() => {
    if (presentedId === null) return
    present(presentedId)
  }, [presentedId, present])
  const isLive = presentedId !== null
  useEffect(() => {
    if (!isLive) return
    return () => present(null)
  }, [isLive, present])

  // Follows the presenter. When they stop, or drop out for a moment, the last
  // slide stays up, and the next presentation carries on from there.
  if (
    show?.kind === "watch" &&
    presentation &&
    presenter &&
    (show.slideId !== presentation.slideId || show.name !== presenter.name)
  )
    setShow({
      kind: "watch",
      name: presenter.name,
      slideId: presentation.slideId,
    })

  if (!api) return null

  const start = (options: { live: boolean; from: string | null }) => {
    const index = Math.max(
      0,
      deck.findIndex(({ id }) => id === options.from),
    )
    const slide = deck[index]
    if (slide)
      setShow({ kind: "present", live: options.live, slideId: slide.id, index })
  }

  const download = async (format: DeckFormat) => {
    setExporting(true)
    const toastId = toast.loading(m.slides_exporting())
    try {
      // Images that are still on their way would be blank in the file.
      await room.imagesLoaded(
        "json",
        {
          elements: api.getSceneElements(),
          appState: api.getAppState(),
          files: api.getFiles(),
        },
        { signal: new AbortController().signal },
      )
      await exportDeck(api, deck, format, drawingName)
      toast.dismiss(toastId)
    } catch (error) {
      console.error("[slides] could not export", error)
      toast.error(m.slides_export_failed(), { id: toastId })
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      {panelOpen && (
        <SlidesPanel
          api={api}
          slides={slides}
          theme={theme}
          revision={revision}
          canEdit={canEdit}
          live={
            // Null without a Room, and for those who only watch in it.
            canEdit && self ? { takenBy: presenter?.name ?? null } : null
          }
          exporting={exporting}
          onPresent={start}
          onExport={(format) => void download(format)}
          onClose={() => onPanelOpenChange(false)}
        />
      )}
      {presentation &&
        presenter &&
        !show &&
        dismissed !== presentation.connectionId && (
          <div className="pointer-events-none absolute inset-x-0 top-16 z-10 flex justify-center">
            <div
              role="status"
              className="pointer-events-auto flex items-center gap-2 rounded-full bg-popover py-1 pr-1 pl-3 text-sm shadow-md ring-1 ring-border"
            >
              <RadioIcon className="size-4 text-live" />
              {m.slides_presenting({ name: presenter.name })}
              <Button
                variant="primary"
                size="sm"
                className="rounded-full"
                onClick={() =>
                  setShow({
                    kind: "watch",
                    name: presenter.name,
                    slideId: presentation.slideId,
                  })
                }
              >
                {m.slides_watch()}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="rounded-full"
                aria-label={m.slides_dismiss()}
                onClick={() => setDismissed(presentation.connectionId)}
              >
                <XIcon />
              </Button>
            </div>
          </div>
        )}
      {show?.kind === "watch" && (
        <SlideShow
          api={api}
          slideId={show.slideId}
          title={titleOf(slides, show.slideId)}
          theme={theme}
          revision={revision}
          status={m.slides_presenting({ name: show.name })}
          message={presenter ? undefined : m.slides_ended()}
          onExit={() => setShow(null)}
        />
      )}
      {show?.kind === "present" && deck.length > 0 && (
        <PresenterShow
          api={api}
          deck={deck}
          slides={slides}
          show={show}
          theme={theme}
          revision={revision}
          isLive={
            presentation !== null &&
            presentation.connectionId === self?.connectionId
          }
          onGo={(slideId, index) => setShow({ ...show, slideId, index })}
          onExit={() => setShow(null)}
        />
      )}
    </>
  )
}

/** Numbered as in the panel, where skipped slides count too. */
const titleOf = (slides: Slide[], id: string) => {
  const index = slides.findIndex((slide) => slide.id === id)
  return index < 0 ? m.slides_title() : slideTitle(slides[index], index)
}

function PresenterShow({
  api,
  deck,
  slides,
  show,
  theme,
  revision,
  isLive,
  onGo,
  onExit,
}: {
  api: ExcalidrawImperativeAPI
  deck: Slide[]
  slides: Slide[]
  show: Extract<Show, { kind: "present" }>
  theme: SlideTheme
  revision: number
  /** The Room has it, so others see it. */
  isLive: boolean
  onGo: (slideId: string, index: number) => void
  onExit: () => void
}) {
  // A slide can be deleted or skipped by someone else while it is up. The one
  // that took its place shows then.
  const found = deck.findIndex(({ id }) => id === show.slideId)
  const index = found < 0 ? Math.min(show.index, deck.length - 1) : found
  const slide = deck[index]
  const moved = slide.id !== show.slideId
  useEffect(() => {
    if (moved) onGo(slide.id, index)
  })
  return (
    <SlideShow
      api={api}
      slideId={slide.id}
      title={titleOf(slides, slide.id)}
      theme={theme}
      revision={revision}
      status={
        isLive && (
          <>
            <RadioIcon className="size-4 text-emerald-400" />
            {m.slides_live()}
          </>
        )
      }
      controls={{
        index,
        count: deck.length,
        notes: slide.notes,
        onGo: (next) => {
          const target = deck[next]
          if (target) onGo(target.id, next)
        },
      }}
      onExit={onExit}
    />
  )
}
