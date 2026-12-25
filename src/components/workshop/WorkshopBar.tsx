// The Room's workshop, for everyone in it: the timer, this person's hidden
// notes, their votes, and the facilitator's controls.

import {
  EyeIcon,
  PlusIcon,
  StickyNoteIcon,
  TimerIcon,
  VoteIcon,
  XIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useState } from "react"
import { DangerConfirmDialog } from "@/components/danger-confirm-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { useRoom } from "@/features/collab/use-room"
import {
  MAX_NOTE_LENGTH,
  MAX_NOTES_EACH,
  MAX_TIMER_MS,
} from "@/features/workshop/protocol"
import { randomId } from "@/lib/random-id"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

export type WorkshopRoom = Pick<
  ReturnType<typeof useRoom>,
  "self" | "others" | "canEdit" | "workshop" | "ownWorkshop" | "workshopChannel"
>

const MINUTE_MS = 60_000
const TIMER_MINUTES = [3, 5, 10, 15, 30]
const VOTE_CHOICES = [1, 3, 5, 10]

/** As the Room decides it: a member who can edit, while there is none. */
export const canStartWorkshop = ({ self, canEdit, workshop }: WorkshopRoom) =>
  self !== null && !self.isGuest && canEdit === true && workshop === null

/** Votes this person can still give. */
export const votesLeft = ({ workshop, ownWorkshop }: WorkshopRoom) =>
  (workshop?.votesEach ?? 0) -
  Object.values(ownWorkshop.votes).reduce((sum, count) => sum + count, 0)

/** Stays up while the connection is gone, so nobody loses what they write. */
export function WorkshopBar({ room }: { room: WorkshopRoom }) {
  const { others, canEdit, workshop, ownWorkshop, workshopChannel } = room
  const [notesOpen, setNotesOpen] = useState(false)
  const [draft, setDraft] = useState("")
  // The Room knows this tab by no name while it is away.
  const [self, setSelf] = useState(room.self)
  if (room.self && room.self !== self) setSelf(room.self)
  const isOffline = room.self === null
  if (!workshop || !self) return null

  const { act } = workshopChannel
  const { facilitators, noteCount, votesEach, votes, timerEndsAt } = workshop
  const leads = facilitators.includes(self.connectionId)
  const leader = others.find(({ connectionId }) =>
    facilitators.includes(connectionId),
  )
  const takesPart = !self.isGuest || canEdit === true
  const isEmpty = noteCount === 0 && Object.keys(votes).length === 0

  return (
    <div className="pointer-events-none absolute inset-x-2 top-16 z-10 flex flex-col items-center gap-2">
      <section
        aria-label={m.workshop_title()}
        className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-xl bg-popover p-1.5 shadow-lg ring-1 ring-border"
      >
        {!leads && !isOffline && (
          <span className="max-w-48 truncate px-2 text-sm text-muted-foreground">
            {leader
              ? m.workshop_led_by({ name: leader.name })
              : m.workshop_no_leader()}
          </span>
        )}
        {timerEndsAt !== null && (
          <Countdown
            endsAt={timerEndsAt}
            onAddMinute={
              leads && !isOffline
                ? (left) =>
                    act({
                      do: "timer",
                      ms: Math.min(left + MINUTE_MS, MAX_TIMER_MS),
                    })
                : undefined
            }
          />
        )}
        {takesPart && (
          <Button
            variant={notesOpen ? "primary" : "secondary"}
            size="sm"
            aria-expanded={notesOpen}
            onClick={() => setNotesOpen(!notesOpen)}
          >
            <StickyNoteIcon />
            {m.workshop_my_notes({ count: ownWorkshop.notes.length })}
          </Button>
        )}
        {votesEach !== null && (
          <span className="flex items-center gap-1.5 px-2 text-sm">
            <VoteIcon aria-hidden className="size-4 text-iris" />
            {takesPart
              ? m.workshop_votes_left({ count: votesLeft(room) })
              : m.workshop_vote_open()}
          </span>
        )}
        {leads && !isOffline && (
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={noteCount === 0}
              onClick={() => act({ do: "reveal" })}
            >
              <EyeIcon />
              {m.workshop_reveal({ count: noteCount })}
            </Button>
            {timerEndsAt === null ? (
              <Choices
                label={m.workshop_timer()}
                icon={<TimerIcon />}
                choices={TIMER_MINUTES}
                text={(count) => m.workshop_minutes({ count })}
                onPick={(minutes) =>
                  act({ do: "timer", ms: minutes * MINUTE_MS })
                }
              />
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => act({ do: "timer", ms: null })}
              >
                {m.workshop_timer_stop()}
              </Button>
            )}
            {votesEach === null ? (
              <Choices
                label={m.workshop_vote_start()}
                icon={<VoteIcon />}
                choices={VOTE_CHOICES}
                text={(count) => m.workshop_votes_each({ count })}
                onPick={(votesEach) => act({ do: "voting", votesEach })}
              />
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => act({ do: "voting", votesEach: null })}
              >
                {m.workshop_vote_stop()}
              </Button>
            )}
            {isEmpty ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => act({ do: "end" })}
              >
                {m.workshop_end()}
              </Button>
            ) : (
              <DangerConfirmDialog
                trigger={
                  <Button variant="ghost" size="sm">
                    {m.workshop_end()}
                  </Button>
                }
                title={m.workshop_end_title()}
                description={m.workshop_end_description({ count: noteCount })}
                confirmLabel={m.workshop_end()}
                pendingLabel={m.workshop_end()}
                onConfirm={async () => {
                  act({ do: "end" })
                }}
              />
            )}
          </>
        )}
        {!leads && !leader && !isOffline && !self.isGuest && canEdit && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => act({ do: "lead" })}
          >
            {m.workshop_take_over()}
          </Button>
        )}
      </section>
      {takesPart && notesOpen && (
        <OwnNotes
          room={room}
          text={draft}
          onType={setDraft}
          onClose={() => setNotesOpen(false)}
        />
      )}
    </div>
  )
}

function Choices({
  label,
  icon,
  choices,
  text,
  onPick,
}: {
  label: string
  icon: ReactNode
  choices: readonly number[]
  text: (choice: number) => string
  onPick: (choice: number) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="secondary" size="sm" />}>
        {icon}
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center">
        {choices.map((choice) => (
          <DropdownMenuItem key={choice} onClick={() => onPick(choice)}>
            {text(choice)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const pad = (value: number) => String(value).padStart(2, "0")

function Countdown({
  endsAt,
  onAddMinute,
}: {
  endsAt: number
  /** Gets the time left. */
  onAddMinute?: (left: number) => void
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])
  const left = Math.max(0, endsAt - now)
  const seconds = Math.ceil(left / 1000)
  const isOver = left === 0
  return (
    <span className="flex items-center gap-1">
      <span
        role="timer"
        aria-label={m.workshop_timer()}
        className={cn(
          "flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium tabular-nums",
          isOver
            ? "bg-destructive text-white"
            : "bg-iris-muted text-iris-strong",
        )}
      >
        <TimerIcon aria-hidden className="size-4" />
        {isOver
          ? m.workshop_time_up()
          : `${Math.floor(seconds / 60)}:${pad(seconds % 60)}`}
      </span>
      {/* Said once, not every second. */}
      <span role="status" className="sr-only">
        {isOver ? m.workshop_time_up() : ""}
      </span>
      {onAddMinute && (
        <Button
          variant="ghost"
          size="sm"
          className="px-2"
          onClick={() => onAddMinute(Math.max(0, endsAt - Date.now()))}
        >
          {m.workshop_add_minute()}
        </Button>
      )}
    </span>
  )
}

/** What this person wrote. Nobody else gets it from the Room until the reveal. */
function OwnNotes({
  room: { ownWorkshop, workshopChannel },
  text,
  onType,
  onClose,
}: {
  room: WorkshopRoom
  /** The note being written. Kept outside, as this list can be closed. */
  text: string
  onType: (text: string) => void
  onClose: () => void
}) {
  const { act } = workshopChannel
  const full = ownWorkshop.notes.length >= MAX_NOTES_EACH
  const canAdd = text.trim() !== "" && !full
  const add = () => {
    if (canAdd && act({ do: "note", id: randomId(), text })) onType("")
  }
  return (
    <section
      aria-label={m.workshop_notes_title()}
      className="pointer-events-auto flex max-h-[min(24rem,60dvh)] w-80 max-w-full flex-col gap-2 rounded-xl bg-popover p-3 shadow-lg ring-1 ring-border"
    >
      <div className="flex items-start gap-2">
        <p className="flex-1 text-xs text-muted-foreground">
          {m.workshop_notes_hint()}
        </p>
        <Button
          variant="ghost"
          size="icon-sm"
          className="-mt-1.5 -mr-1.5 size-7"
          aria-label={m.workshop_notes_close()}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          add()
        }}
      >
        <textarea
          autoFocus
          value={text}
          maxLength={MAX_NOTE_LENGTH}
          rows={2}
          aria-label={m.workshop_note_placeholder()}
          placeholder={m.workshop_note_placeholder()}
          onChange={(event) => onType(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey) return
            event.preventDefault()
            add()
          }}
          className="min-h-14 min-w-0 flex-1 resize-none rounded-md bg-well px-2.5 py-1.5 text-sm shadow-well outline-none placeholder:text-muted-foreground/50 focus-visible:ring-[2px] focus-visible:ring-ring/30"
        />
        <Button
          type="submit"
          variant="primary"
          size="icon-sm"
          aria-label={m.workshop_note_add()}
          title={m.workshop_note_add()}
          disabled={!canAdd}
        >
          <PlusIcon />
        </Button>
      </form>
      {ownWorkshop.notes.length > 0 && (
        <ul className="flex min-h-0 flex-col gap-1.5 overflow-y-auto">
          {ownWorkshop.notes.map((note) => (
            <li
              key={note.id}
              className="flex items-start gap-1 rounded-md bg-[#ffec99] py-1 pr-1 pl-2.5 text-sm text-[#1e1e1e]"
            >
              <span className="min-w-0 flex-1 py-0.5 break-words whitespace-pre-wrap">
                {note.text}
                {!note.isSent && (
                  // Later than the Room's usual answer.
                  <span className="block animate-in text-xs fade-in-0 fill-mode-backwards text-[#1e1e1e]/60 delay-1000">
                    {m.workshop_note_unsent()}
                  </span>
                )}
              </span>
              <button
                type="button"
                aria-label={m.workshop_note_remove()}
                onClick={() => act({ do: "note", id: note.id, text: "" })}
                className="shrink-0 rounded p-1 text-[#1e1e1e]/60 hover:text-[#1e1e1e]"
              >
                <XIcon className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
