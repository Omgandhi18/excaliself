// Dot votes on the canvas. Like comment pins these are DOM, never scene
// elements, so they stay out of exports, the scene, and undo.

import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { MinusIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { placePin, usePlacedOnCanvas } from "@/hooks/use-placed-on-canvas"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { votesLeft, type WorkshopRoom } from "./WorkshopBar"

/** More would cover the canvas. Those with votes come first. */
const MAX_SHOWN = 300

/** What people vote on: sticky notes, pictures, and shapes with a text. */
const isVotable = ({ type, boundElements }: ExcalidrawElement) =>
  type === "stickynote" ||
  type === "image" ||
  ((type === "rectangle" || type === "ellipse" || type === "diamond") &&
    boundElements?.some((bound) => bound.type === "text") === true)

export function VotesLayer({
  api,
  room,
}: {
  api: ExcalidrawImperativeAPI | null
  room: WorkshopRoom
}) {
  const { workshop } = room
  const isOn =
    workshop !== null &&
    (workshop.votesEach !== null || Object.keys(workshop.votes).length > 0)
  if (!api || !isOn) return null
  return <Votes api={api} room={room} />
}

function Votes({
  api,
  room,
}: {
  api: ExcalidrawImperativeAPI
  room: WorkshopRoom
}) {
  const { self, canEdit, workshop, ownWorkshop, workshopChannel } = room
  const votes = workshop?.votes ?? {}
  const isOpen = workshop?.votesEach != null
  const takesPart = isOpen && (self?.isGuest === false || canEdit === true)
  const left = votesLeft(room)

  const [votable, setVotable] = useState<readonly string[]>([])
  useEffect(() => {
    const update = () => {
      const ids = api
        .getSceneElements()
        .filter(isVotable)
        .map(({ id }) => id)
      setVotable((current) =>
        current.length === ids.length && current.every((id, i) => id === ids[i])
          ? current
          : ids,
      )
    }
    update()
    return api.onChange(update)
  }, [api])

  const voted = votable.filter((id) => votes[id] > 0)
  const shown = (
    takesPart ? [...voted, ...votable.filter((id) => !(votes[id] > 0))] : voted
  ).slice(0, MAX_SHOWN)

  const nodes = useRef(new Map<string, HTMLElement>())
  usePlacedOnCanvas(api, shown.length > 0, () => {
    const view = api.getAppState()
    const elements = api.getSceneElementsMapIncludingDeleted()
    for (const [id, node] of nodes.current) {
      const element = elements.get(id)
      if (!element) continue
      placePin(
        node,
        {
          left: (element.x + element.width + view.scrollX) * view.zoom.value,
          top: (element.y + view.scrollY) * view.zoom.value,
        },
        view,
      )
    }
  })

  const vote = (elementId: string, count: number) =>
    workshopChannel.act({ do: "vote", elementId, count })

  return (
    // z-[3]: above the canvas, below Excalidraw's menus (z 4).
    <div className="pointer-events-none absolute inset-0 z-[3] overflow-hidden">
      {shown.map((id) => {
        const total = votes[id] ?? 0
        const own = ownWorkshop.votes[id] ?? 0
        const label = m.workshop_votes_on({ count: total, own })
        return (
          <div
            key={id}
            ref={(node) => {
              if (node) nodes.current.set(id, node)
              return () => {
                nodes.current.delete(id)
              }
            }}
            className="absolute top-0 left-0"
          >
            <div className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center rounded-full bg-popover shadow-md ring-1 ring-border">
              {takesPart && own > 0 && (
                <button
                  type="button"
                  aria-label={m.workshop_vote_remove()}
                  onClick={() => vote(id, own - 1)}
                  className="pointer-events-auto rounded-l-full py-1 pr-0.5 pl-1.5 text-muted-foreground hover:text-foreground"
                >
                  <MinusIcon className="size-3.5" />
                </button>
              )}
              <button
                type="button"
                aria-label={label}
                title={label}
                disabled={!takesPart || left <= 0}
                onClick={() => vote(id, own + 1)}
                className="pointer-events-auto flex items-center gap-1 rounded-full px-2 py-0.5 text-sm font-medium tabular-nums enabled:hover:bg-accent"
              >
                <span
                  aria-hidden
                  className={cn(
                    "size-2.5 rounded-full ring-2 ring-iris",
                    own > 0 && "bg-iris",
                  )}
                />
                {total}
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
