// The text box for a new thread, a reply, or an edit. Enter sends,
// Shift+Enter adds a line, "@" offers the members to mention.

import { useQuery } from "@tanstack/react-query"
import { useId, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { UserAvatar } from "@/components/user-avatar"
import { MAX_COMMENT_LENGTH } from "@/features/comments/limits"
import { matchingPeople, typedMention } from "@/features/comments/mentions"
import { mentionablePeopleQueryOptions } from "@/features/comments/queries"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

const SHOW_COUNT_FROM = MAX_COMMENT_LENGTH - 200
const MAX_SUGGESTIONS = 6

export function CommentComposer({
  drawingId,
  initialBody = "",
  placeholder,
  submitLabel,
  pending,
  autoFocus = false,
  onSubmit,
  onCancel,
}: {
  drawingId: string
  initialBody?: string
  placeholder?: string
  submitLabel: string
  pending: boolean
  autoFocus?: boolean
  onSubmit: (body: string) => void
  onCancel?: () => void
}) {
  const [body, setBody] = useState(initialBody)
  const length = [...body.trim()].length
  const tooLong = length > MAX_COMMENT_LENGTH
  const canSubmit = length > 0 && !tooLong && !pending
  const submit = () => {
    if (canSubmit) onSubmit(body)
  }

  const box = useRef<HTMLTextAreaElement>(null)
  const [caret, setCaret] = useState(0)
  // Escape hides the list until the text changes.
  const [dismissed, setDismissed] = useState(false)
  const typed = dismissed ? null : typedMention(body.slice(0, caret))
  const { data: people = [] } = useQuery({
    ...mentionablePeopleQueryOptions(drawingId),
    enabled: typed !== null,
  })
  const suggestions =
    typed === null
      ? []
      : matchingPeople(typed, people).slice(0, MAX_SUGGESTIONS)
  const [picked, setPicked] = useState(0)
  const active = Math.min(picked, suggestions.length - 1)
  const listId = useId()
  const optionId = (index: number) => `${listId}-${index}`

  // Where the caret goes once the picked name is in the box.
  const nextCaret = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (nextCaret.current === null) return
    box.current?.setSelectionRange(nextCaret.current, nextCaret.current)
    nextCaret.current = null
  })
  const mention = (name: string) => {
    if (typed === null) return
    const before = `${body.slice(0, caret - typed.length)}${name} `
    nextCaret.current = before.length
    setBody(before + body.slice(caret))
    setCaret(before.length)
    setDismissed(true)
    box.current?.focus()
  }

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <textarea
        ref={box}
        value={body}
        placeholder={placeholder}
        aria-label={placeholder ?? submitLabel}
        aria-autocomplete="list"
        aria-controls={suggestions.length > 0 ? listId : undefined}
        aria-activedescendant={
          suggestions.length > 0 ? optionId(active) : undefined
        }
        autoFocus={autoFocus}
        rows={2}
        onChange={(event) => {
          setBody(event.target.value)
          setCaret(event.target.selectionStart)
          setDismissed(false)
          setPicked(0)
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={(event) => {
          if (suggestions.length > 0 && !event.shiftKey) {
            const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
            if (step) {
              event.preventDefault()
              setPicked(
                (active + step + suggestions.length) % suggestions.length,
              )
              return
            }
            if (event.key === "Enter" || event.key === "Tab") {
              event.preventDefault()
              mention(suggestions[active].name)
              return
            }
            if (event.key === "Escape") {
              event.preventDefault()
              setDismissed(true)
              return
            }
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault()
            submit()
          } else if (event.key === "Escape" && onCancel) {
            // Tells the layer's Escape handler this one was taken.
            event.preventDefault()
            onCancel()
          }
        }}
        className="max-h-40 min-h-14 w-full resize-none rounded-md border border-transparent bg-well px-2.5 py-1.5 text-sm shadow-well outline-none placeholder:text-muted-foreground/50 focus-visible:border-ring focus-visible:ring-[2px] focus-visible:ring-ring/30 [field-sizing:content]"
      />
      {suggestions.length > 0 && (
        <div
          id={listId}
          role="listbox"
          aria-label={m.mentions_pick()}
          className="max-h-40 overflow-y-auto rounded-md border border-border p-1"
        >
          {suggestions.map((person, index) => (
            <button
              key={person.id}
              id={optionId(index)}
              type="button"
              role="option"
              aria-selected={index === active}
              tabIndex={-1}
              // Keeps the focus, and with it the caret, in the box.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => mention(person.name)}
              className={cn(
                "flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-sm hover:bg-accent",
                index === active && "bg-accent",
              )}
            >
              <UserAvatar
                initials={person.initials}
                image={person.image}
                className="size-5"
              />
              <span className="truncate">{person.name}</span>
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        {length >= SHOW_COUNT_FROM && (
          <span
            className={cn(
              "text-xs tabular-nums text-muted-foreground",
              tooLong && "text-destructive",
            )}
          >
            {length}/{MAX_COMMENT_LENGTH}
          </span>
        )}
        <div className="ml-auto flex gap-2">
          {onCancel && (
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              {m.comments_cancel()}
            </Button>
          )}
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={!canSubmit}
          >
            {submitLabel}
          </Button>
        </div>
      </div>
    </form>
  )
}
