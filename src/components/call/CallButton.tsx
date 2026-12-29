import { PhoneIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { useRoom } from "@/features/collab/use-room"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

export type CallRoom = Pick<
  ReturnType<typeof useRoom>,
  "self" | "others" | "canEdit" | "call" | "callState" | "callMembers"
>

/**
 * As the Room decides it: any member, and a guest whose link lets them edit.
 * Guests on a view-only link are left out, as such a link can be public.
 * Never on plain HTTP: browsers give no microphone or screen there.
 */
export const canCall = ({ self, canEdit }: CallRoom) =>
  self !== null && window.isSecureContext && (!self.isGuest || canEdit === true)

/** What the way into the call says, with how many are in it. */
export const callLabel = ({ callMembers }: CallRoom) =>
  callMembers.length > 0
    ? m.call_join({ count: callMembers.length })
    : m.call_start()

/** The way into the call. Nothing outside a Room, or once in the call. */
export function CallButton({
  room,
  className,
}: {
  room: CallRoom
  className?: string
}) {
  if (!canCall(room) || room.callState.status !== "out") return null
  const count = room.callMembers.length
  const label = callLabel(room)
  return (
    <Button
      onClick={() => room.call.join()}
      aria-label={label}
      title={label}
      className={cn("gap-1.5 px-2.5", className)}
    >
      <PhoneIcon className="h-3.5 w-3.5" />
      {count > 0 && (
        <span className="min-w-4 rounded-full bg-live-muted px-1 text-[11px] leading-4 text-live tabular-nums">
          {count}
        </span>
      )}
    </Button>
  )
}
