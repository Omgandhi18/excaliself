import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import type { ClientMessage } from "@/features/collab/protocol"
import { m } from "@/paraglide/messages"
import { type CallProblem, type CallState, createCall } from "./call"

const PROBLEMS: Record<CallProblem, () => string> = {
  full: m.call_problem_full,
  denied: m.call_problem_denied,
  mic: m.call_problem_mic,
  insecure: m.call_problem_insecure,
  screen: m.call_problem_screen,
}

/** The call of one Room socket. `useRoom` feeds it what the Room says. */
export function useCall(send: (message: ClientMessage) => boolean) {
  const [state, setState] = useState<CallState>({
    status: "out",
    mic: false,
    screen: false,
    peers: new Map(),
  })
  const sendRef = useRef(send)
  sendRef.current = send
  const [call] = useState(() =>
    createCall({
      send: (message) => sendRef.current(message),
      onChange: setState,
      onProblem: (problem) =>
        toast.error(PROBLEMS[problem](), { id: `call:${problem}` }),
    }),
  )
  // The drawing was closed: the microphone must not stay on.
  useEffect(() => () => call.leave(), [call])
  return { state, call }
}
