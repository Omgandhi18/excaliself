import { useMemo, useState } from "react"
import type { ClientMessage } from "@/features/collab/protocol"
import type { OwnWorkshop, WorkshopAction, WorkshopView } from "./protocol"

const NOTHING: OwnWorkshop = { notes: [], votes: {} }

/** The workshop as this tab shows it. */
export type LiveWorkshop = WorkshopView & {
  /** By this device's clock, which the Room's may differ from. */
  timerEndsAt: number | null
}

/** This tab's half of the Room's workshop. The Room decides; this only shows. */
export function useWorkshop(send: (message: ClientMessage) => boolean) {
  const [workshop, setWorkshop] = useState<LiveWorkshop | null>(null)
  const [ownWorkshop, setOwn] = useState(NOTHING)
  // Stable, so the socket's effect can hold it.
  const workshopChannel = useMemo(
    () => ({
      receiveView(view: WorkshopView | null) {
        setWorkshop(
          view && {
            ...view,
            timerEndsAt:
              view.timerMs === null ? null : Date.now() + view.timerMs,
          },
        )
        if (!view) setOwn(NOTHING)
      },
      receiveOwn: setOwn,
      act: (action: WorkshopAction) =>
        send({ type: "WORKSHOP", payload: action }),
    }),
    [send],
  )
  return { workshop, ownWorkshop, workshopChannel }
}
