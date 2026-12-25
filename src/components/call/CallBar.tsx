// While in a call: who is in it and whose microphone is on, this tab's own
// controls, the others' voices, and a shared screen.

import {
  Maximize2Icon,
  MicIcon,
  MicOffIcon,
  Minimize2Icon,
  PhoneOffIcon,
  ScreenShareIcon,
  ScreenShareOffIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { UserAvatar } from "@/components/user-avatar"
import type { PeerView } from "@/features/call/call"
import { initialsOf } from "@/features/collab/identity"
import type { Participant } from "@/features/collab/protocol"
import { MAX_CALL_PARTICIPANTS } from "@/features/collab/protocol"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import type { CallRoom } from "./CallButton"

export function CallBar({ room }: { room: CallRoom }) {
  const { self, others, call, callState, callMembers } = room
  if (callState.status === "out") return null

  const personOf = (id: string) =>
    others.find(({ connectionId }) => connectionId === id)
  // Two people can start at the same moment: the first in the list shows.
  const sharer = callMembers.find(
    ({ connectionId, screen }) => screen && connectionId !== self?.connectionId,
  )
  const sharerName = (sharer && personOf(sharer.connectionId)?.name) ?? null
  const screen = sharer
    ? (callState.peers.get(sharer.connectionId)?.screen ?? null)
    : null

  return (
    <>
      {[...callState.peers].map(
        ([id, { audio }]) => audio && <Voice key={id} stream={audio} />,
      )}
      {screen && sharerName && (
        <SharedScreen stream={screen} name={sharerName} />
      )}
      <section
        aria-label={m.call_title()}
        className="absolute bottom-4 left-1/2 z-10 flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-1.5 rounded-full bg-popover p-1.5 shadow-lg ring-1 ring-border [.excalidraw:has(.App-bottom-bar)~&]:bottom-30"
      >
        {callState.status === "joining" ? (
          <p role="status" className="px-3 text-sm text-muted-foreground">
            {m.call_connecting()}
          </p>
        ) : (
          <ul
            className="flex min-w-0 items-center gap-1 px-1"
            title={m.call_limit({
              count: callMembers.length,
              max: MAX_CALL_PARTICIPANTS,
            })}
          >
            {self && (
              <Person person={self} name={m.call_you()} mic={callState.mic} />
            )}
            {callMembers.map(({ connectionId, mic }) => {
              const person = personOf(connectionId)
              return (
                person && (
                  <Person
                    key={connectionId}
                    person={person}
                    name={person.name}
                    mic={mic}
                    connection={callState.peers.get(connectionId)?.connection}
                  />
                )
              )
            })}
          </ul>
        )}
        <CallControl
          label={callState.mic ? m.call_mic_off() : m.call_mic_on()}
          pressed={callState.mic}
          onClick={() => void call.toggleMic()}
        >
          {callState.mic ? <MicIcon /> : <MicOffIcon />}
        </CallControl>
        <CallControl
          label={
            callState.screen
              ? m.call_screen_off()
              : sharerName
                ? m.call_screen_taken({ name: sharerName })
                : m.call_screen_on()
          }
          pressed={callState.screen}
          disabled={!callState.screen && sharer !== undefined}
          onClick={() => void call.toggleScreen()}
        >
          {callState.screen ? <ScreenShareOffIcon /> : <ScreenShareIcon />}
        </CallControl>
        <Button
          variant="destructive"
          size="icon-sm"
          className="rounded-full"
          aria-label={m.call_leave()}
          title={m.call_leave()}
          onClick={() => call.leave()}
        >
          <PhoneOffIcon />
        </Button>
      </section>
    </>
  )
}

function CallControl({
  label,
  pressed,
  ...props
}: {
  label: string
  pressed: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Button
      variant={pressed ? "primary" : "secondary"}
      size="icon-sm"
      className="rounded-full"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      {...props}
    />
  )
}

/** Without `connection`: this tab itself. */
function Person({
  person,
  name,
  mic,
  connection = "connected",
}: {
  person: Participant
  name: string
  mic: boolean
  connection?: PeerView["connection"]
}) {
  const label =
    connection === "failed"
      ? m.call_person_failed({ name })
      : connection === "connecting"
        ? m.call_person_connecting({ name })
        : mic
          ? m.call_person_talking({ name })
          : m.call_person_muted({ name })
  const Badge =
    connection === "failed" ? TriangleAlertIcon : mic ? MicIcon : MicOffIcon
  return (
    <li role="img" aria-label={label} title={label} className="relative">
      <UserAvatar
        initials={initialsOf(person.name)}
        image={person.image}
        className={cn(
          "size-8 text-[0.6875rem] text-white",
          connection === "connecting" && "animate-pulse opacity-60",
        )}
        style={{ backgroundColor: person.color.background }}
      />
      <span
        className={cn(
          "absolute -right-0.5 -bottom-0.5 flex size-4 items-center justify-center rounded-full ring-2 ring-popover [&_svg]:size-2.5",
          connection === "failed"
            ? "bg-destructive text-white"
            : mic
              ? "bg-live text-white"
              : "bg-muted text-muted-foreground",
        )}
      >
        <Badge />
      </span>
    </li>
  )
}

/** Plays one person. A stream can't be set as an attribute. */
function Voice({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream
  }, [stream])
  return <audio ref={ref} autoPlay />
}

function SharedScreen({ stream, name }: { stream: MediaStream; name: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [large, setLarge] = useState(false)
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream
  }, [stream])
  const label = m.call_screen_of({ name })
  const sizeLabel = large ? m.call_screen_smaller() : m.call_screen_larger()
  return (
    <figure
      className={cn(
        "absolute z-20 flex flex-col overflow-hidden rounded-lg bg-popover shadow-lg ring-1 ring-border",
        large
          ? "inset-x-4 top-16 bottom-20"
          : "right-3 bottom-20 w-96 max-w-[calc(100%-1.5rem)]",
      )}
    >
      <figcaption className="flex items-center gap-2 py-1 pr-1 pl-3 text-sm">
        <ScreenShareIcon className="size-4 shrink-0 text-live" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={sizeLabel}
          title={sizeLabel}
          onClick={() => setLarge(!large)}
        >
          {large ? <Minimize2Icon /> : <Maximize2Icon />}
        </Button>
      </figcaption>
      <video
        ref={ref}
        autoPlay
        playsInline
        muted
        aria-label={label}
        className="min-h-0 w-full flex-1 bg-black object-contain"
      />
    </figure>
  )
}
