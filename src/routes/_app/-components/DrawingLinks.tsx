import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Link2Icon, Search } from "lucide-react"
import { type ReactNode, useMemo, useState } from "react"
import { toast } from "sonner"
import { SpaceLabel } from "@/components/space-label"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { Space } from "@/db/schema"
import { drawingLink, linkedDrawingId } from "@/features/drawing-links/link"
import { backlinksQueryOptions } from "@/features/drawing-links/queries"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

/** Enough to find one by a few letters; the rest needs another letter. */
const MAX_CHOICES = 50

type LinkedDrawing = { id: string; name: string; space: Space }

/** An embed's link is its own address, so it can't go to a drawing too. */
const canTakeLink = ({ type }: { type: string }) =>
  type !== "embeddable" && type !== "iframe"

/** What the member picked on the canvas, among what a link can go on. */
function linkableSelection(api: ExcalidrawImperativeAPI) {
  const { selectedElementIds } = api.getAppState()
  return api
    .getSceneElements()
    .filter((element) => selectedElementIds[element.id] && canTakeLink(element))
    .map(({ id }) => id)
}

/** Links the elements, as one step to undo. */
function linkElements(
  api: ExcalidrawImperativeAPI,
  ids: string[],
  drawingId: string,
) {
  const picked = new Set(ids)
  api.updateScene({
    elements: api
      .getSceneElementsIncludingDeleted()
      .map((element) =>
        picked.has(element.id)
          ? newElementWith(element, { link: drawingLink(drawingId) })
          : element,
      ),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  })
}

/**
 * The drawings this one is linked with, both ways, and the way to link what is
 * selected. Titles come from the member's own list and access, so a drawing
 * they can't see is never named.
 */
export function DrawingLinksDialog({
  drawingId,
  excalidrawAPI,
  canEdit,
  open,
  onOpenChange,
}: {
  drawingId: string
  excalidrawAPI: ExcalidrawImperativeAPI
  canEdit: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{m.links_title()}</DialogTitle>
          <DialogDescription className="sr-only">
            {m.links_description()}
          </DialogDescription>
        </DialogHeader>
        <Links
          drawingId={drawingId}
          api={excalidrawAPI}
          canEdit={canEdit}
          close={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

/** Mounted while the dialog is open, so it reads the canvas as it is then. */
function Links({
  drawingId,
  api,
  canEdit,
  close,
}: {
  drawingId: string
  api: ExcalidrawImperativeAPI
  canEdit: boolean
  close: () => void
}) {
  const { data: drawings = [] } = useQuery(drawingsQueryOptions())
  const { data: backlinks } = useQuery(backlinksQueryOptions(drawingId))
  const [selection] = useState(() => linkableSelection(api))
  const [linkedIds] = useState(
    () =>
      new Set(
        api.getSceneElements().flatMap(({ link }) => {
          const id = linkedDrawingId(link, location.origin)
          return id && id !== drawingId ? [id] : []
        }),
      ),
  )
  const linked = drawings.filter(({ id }) => linkedIds.has(id))
  const unknown = linkedIds.size - linked.length

  return (
    <>
      {canEdit && (
        <Section title={m.links_add()}>
          {selection.length === 0 ? (
            <Note>{m.links_select_first()}</Note>
          ) : (
            <DrawingPicker
              drawings={drawings.filter(({ id }) => id !== drawingId)}
              onPick={({ id, name }) => {
                linkElements(api, selection, id)
                toast.success(m.links_added({ name }))
                close()
              }}
            />
          )}
        </Section>
      )}
      <Section title={m.links_from()}>
        {backlinks?.length === 0 && <Note>{m.links_from_none()}</Note>}
        <DrawingList drawings={backlinks ?? []} onOpen={close} />
      </Section>
      <Section title={m.links_to()}>
        {linkedIds.size === 0 && <Note>{m.links_to_none()}</Note>}
        <DrawingList drawings={linked} onOpen={close} />
        {unknown > 0 && <Note>{m.links_unknown({ count: unknown })}</Note>}
      </Section>
    </>
  )
}

const ROW_CLASS =
  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  )
}

const Note = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
)

function DrawingRow({ name, space }: LinkedDrawing) {
  return (
    <>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <SpaceLabel space={space} className="text-xs text-muted-foreground" />
    </>
  )
}

function DrawingList({
  drawings,
  onOpen,
}: {
  drawings: LinkedDrawing[]
  onOpen: () => void
}) {
  if (drawings.length === 0) return null
  return (
    <ul className="-mx-2">
      {drawings.map((drawing) => (
        <li key={drawing.id}>
          <Link
            to="/draw/$id"
            params={{ id: drawing.id }}
            onClick={onOpen}
            className={ROW_CLASS}
          >
            <DrawingRow {...drawing} />
          </Link>
        </li>
      ))}
    </ul>
  )
}

function DrawingPicker({
  drawings,
  onPick,
}: {
  drawings: LinkedDrawing[]
  onPick: (drawing: LinkedDrawing) => void
}) {
  const [query, setQuery] = useState("")
  const found = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return drawings
      .filter(({ name }) => name.toLowerCase().includes(needle))
      .slice(0, MAX_CHOICES)
  }, [drawings, query])
  return (
    <>
      <label className="flex items-center gap-2 rounded-md bg-well px-3 py-2 shadow-well">
        <Search
          aria-hidden
          className="h-4 w-4 shrink-0 text-muted-foreground"
        />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !found[0]) return
            event.preventDefault()
            onPick(found[0])
          }}
          aria-label={m.links_search()}
          placeholder={m.links_search()}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/60"
        />
      </label>
      {found.length === 0 ? (
        <Note>{m.links_no_match()}</Note>
      ) : (
        <ul className="-mx-2 max-h-48 overflow-y-auto">
          {found.map((drawing) => (
            <li key={drawing.id}>
              <button
                type="button"
                className={ROW_CLASS}
                onClick={() => onPick(drawing)}
              >
                <DrawingRow {...drawing} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/** How many drawings link here, next to the canvas. Nothing when none do. */
export function BacklinksButton({
  drawingId,
  onClick,
  className,
}: {
  drawingId: string
  onClick: () => void
  className?: string
}) {
  const { data: count = 0 } = useQuery({
    ...backlinksQueryOptions(drawingId),
    select: (backlinks) => backlinks.length,
  })
  if (count === 0) return null
  const label = m.links_count({ count })
  return (
    <Button
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn("gap-1.5 px-2.5", className)}
    >
      <Link2Icon className="h-3.5 w-3.5" />
      <span className="text-xs tabular-nums">{count}</span>
    </Button>
  )
}
