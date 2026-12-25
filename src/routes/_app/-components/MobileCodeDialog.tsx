import type {
  ExcalidrawFrameLikeElement,
  NonDeleted,
} from "@excalidraw/excalidraw/element/types"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { useMutation } from "@tanstack/react-query"
import { Check, Copy, Download, Loader2 } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  MOBILE_TARGET_INFO,
  MOBILE_TARGETS,
  type MobileTarget,
} from "@/features/ai/mobile"
import {
  codeFromWireframe,
  selectedParts,
  type Wireframe,
  wireframeOf,
} from "@/features/ai/wireframe"
import { downloadFile } from "@/features/drawings/export"
import { useCopy } from "@/hooks/use-copy"
import { m } from "@/paraglide/messages"

type FrameElement = NonDeleted<ExcalidrawFrameLikeElement>

/**
 * Turns what is selected on the canvas into the code of a mobile screen, to
 * copy or download. The code stays until the wireframe changes or the member
 * leaves the drawing.
 */
export function MobileCodeDialog({
  excalidrawAPI,
  open,
  onOpenChange,
}: {
  excalidrawAPI: ExcalidrawImperativeAPI
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const group = useId()
  const [wireframe, setWireframe] = useState<Wireframe | null>(null)
  const [target, setTarget] = useState<MobileTarget>("swiftui")
  const [code, setCode] = useState<Partial<Record<MobileTarget, string>>>({})
  const { copied, copy } = useCopy()

  // The wireframe on show, for answers that come after it changed.
  const current = useRef<string | null>(null)
  useEffect(() => {
    if (!open) return
    let stale = false
    const parts = selectedParts(
      excalidrawAPI.getSceneElements(),
      excalidrawAPI.getAppState().selectedElementIds,
    )
    if (parts.elements.length === 0) {
      current.current = null
      setWireframe(null)
      return
    }
    wireframeOf(
      excalidrawAPI,
      parts.elements,
      parts.frame as FrameElement | null,
    ).then(
      (next) => {
        if (stale || next.image === current.current) return
        current.current = next.image
        setWireframe(next)
        setCode({})
      },
      () => {
        if (!stale) setWireframe(null)
      },
    )
    return () => {
      stale = true
    }
  }, [open, excalidrawAPI])

  const generate = useMutation({
    mutationFn: async (input: {
      wireframe: Wireframe
      target: MobileTarget
    }) => {
      const show = (text: string) => {
        if (input.wireframe.image === current.current)
          setCode((all) => ({ ...all, [input.target]: text }))
      }
      show("")
      show(
        await codeFromWireframe(
          { ...input.wireframe, target: input.target },
          show,
        ),
      )
    },
  })
  const writing = generate.isPending ? generate.variables.target : null
  const shown = code[target]
  const { fileName } = MOBILE_TARGET_INFO[target]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{m.mobile_code_title()}</DialogTitle>
          <DialogDescription>{m.mobile_code_description()}</DialogDescription>
        </DialogHeader>
        {wireframe ? (
          <img
            src={wireframe.image}
            alt={m.mobile_code_wireframe()}
            className="max-h-40 w-full rounded-md border border-border bg-white object-contain p-2"
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            {m.mobile_code_empty()}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <fieldset className="flex flex-wrap gap-1">
            <legend className="sr-only">{m.mobile_code_target()}</legend>
            {MOBILE_TARGETS.map((id) => (
              <label
                key={id}
                className="cursor-pointer rounded-md border border-transparent px-2.5 py-1.5 text-sm hover:bg-accent has-checked:border-iris has-checked:bg-iris-muted has-focus-visible:ring-2 has-focus-visible:ring-iris"
              >
                <input
                  type="radio"
                  name={group}
                  className="sr-only"
                  checked={target === id}
                  onChange={() => setTarget(id)}
                />
                {MOBILE_TARGET_INFO[id].label}
              </label>
            ))}
          </fieldset>
          <Button
            variant="primary"
            className="ml-auto"
            disabled={!wireframe || generate.isPending}
            onClick={() => wireframe && generate.mutate({ wireframe, target })}
          >
            {generate.isPending && (
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
            )}
            {generate.isPending
              ? m.mobile_code_writing()
              : shown
                ? m.mobile_code_again()
                : m.mobile_code_generate()}
          </Button>
        </div>
        {generate.error && (
          <p role="alert" className="text-sm text-destructive">
            {generate.error.message}
          </p>
        )}
        {shown && (
          <div className="min-w-0 overflow-hidden rounded-md border border-border">
            <div className="flex items-center gap-1 border-b border-hairline bg-muted/40 py-1 pr-1 pl-3">
              <span className="mr-auto truncate font-mono text-xs text-muted-foreground">
                {fileName}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={writing === target}
                onClick={() => copy(shown)}
              >
                {copied === shown ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copied === shown ? m.share_copied() : m.mobile_code_copy()}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={writing === target}
                onClick={() => downloadFile(new File([shown], fileName))}
              >
                <Download className="h-3.5 w-3.5" />
                {m.mobile_code_download()}
              </Button>
            </div>
            <pre className="max-h-80 overflow-auto p-3 font-mono text-xs leading-relaxed">
              <code>{shown}</code>
            </pre>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
