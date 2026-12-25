import { useRef, useState } from "react"
import { toast } from "sonner"
import type { ClientMessage } from "@/features/collab/protocol"
import { m } from "@/paraglide/messages"
import { createWorkshopChannel, NO_WORKSHOP } from "./channel"

export const toastLostNotes = (texts: string[]) =>
  toast.error(m.workshop_notes_lost({ count: texts.length }), {
    // To copy from: nothing else has them.
    description: texts.join("\n"),
    duration: Number.POSITIVE_INFINITY,
    closeButton: true,
  })

/** The workshop of one Room socket. `useRoom` feeds it what the Room says. */
export function useWorkshop(send: (message: ClientMessage) => boolean) {
  const [state, setState] = useState(NO_WORKSHOP)
  const sendRef = useRef(send)
  sendRef.current = send
  const [workshopChannel] = useState(() =>
    createWorkshopChannel({
      send: (message) => sendRef.current(message),
      onChange: setState,
      onLost: toastLostNotes,
    }),
  )
  return { ...state, workshopChannel }
}
