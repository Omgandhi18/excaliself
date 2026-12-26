import { ParaglideMessage } from "@inlang/paraglide-js-react"
import type { LucideIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { HintKey } from "@/components/key-hint"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useDeferredFocusSelect } from "@/hooks/use-deferred-focus-select"
import type { m } from "@/paraglide/messages"

/** One name in a dialog. Enter submits a non-empty one and closes it. */
export function NameDialog({
  open,
  onOpenChange,
  icon: Icon,
  initialName,
  title,
  placeholder,
  hint,
  submitLabel,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  icon: LucideIcon
  initialName: string
  title: string
  placeholder: string
  hint: typeof m.rename_hint | typeof m.templates_save_hint
  /** On the button that touch screens get in place of the hint. */
  submitLabel: string
  onSubmit: (name: string) => void
}) {
  const [name, setName] = useState(initialName)
  const inputRef = useRef<HTMLInputElement | null>(null)
  // The whole dialog exists to type a name into — focus it on open, with the
  // current name selected so typing replaces it. Deferred: an autoFocus'd
  // input's onFocus never fires, and a closing menu would steal focus back.
  useDeferredFocusSelect(inputRef, open)

  // The host keeps this component mounted across opens — refill from the
  // current name on every open so a previous edit can't leak into the next
  useEffect(() => {
    if (open) setName(initialName)
  }, [open, initialName])

  const submit = () => {
    const trimmed = name.trim()
    if (!trimmed) return
    onSubmit(trimmed)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="top-[30%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-sm"
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <div className="m-2 flex items-center gap-2.5 rounded-md bg-well px-3 py-2.5 shadow-well">
          <Icon className="h-4 w-4 shrink-0 text-iris" strokeWidth={2.5} />
          <input
            ref={inputRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            enterKeyHint="done"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                submit()
              }
            }}
            placeholder={placeholder}
            className="flex-1 bg-transparent text-sm text-foreground outline-none pointer-coarse:-my-2 pointer-coarse:h-10 placeholder:text-muted-foreground/60"
          />
        </div>
        <div className="flex items-center justify-between border-t border-hairline bg-muted/40 px-4 py-2 pointer-coarse:py-1.5">
          <span className="text-xs text-muted-foreground/60">{title}</span>
          <span className="flex items-center gap-1 text-xs text-muted-foreground/60 pointer-coarse:hidden">
            <ParaglideMessage message={hint} markup={{ key: HintKey }} />
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="-mr-3 hidden text-iris pointer-coarse:inline-flex"
            disabled={!name.trim()}
            onClick={submit}
          >
            {submitLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
