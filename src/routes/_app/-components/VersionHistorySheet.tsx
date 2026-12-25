import {
  CaptureUpdateAction,
  exportScene,
  getNonDeletedElements,
} from "@excalidraw/excalidraw"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { buildInitialSceneData } from "@/features/drawings/scene"
import { withVersion } from "@/features/versions/apply"
import { MAX_VERSIONS } from "@/features/versions/limits"
import {
  versionQueryOptions,
  versionsQueryOptions,
} from "@/features/versions/queries"
import { beforeRestore, copyVersion } from "@/features/versions/server"
import { formatAgo } from "@/lib/relative-time"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { getLocale } from "@/paraglide/runtime"

/** Twice the panel's width, for sharp screens. */
const PREVIEW_PIXELS = 832

type Props = {
  drawingId: string
  excalidrawAPI: ExcalidrawImperativeAPI | null
  theme: "light" | "dark"
  /** Sends this tab's edits to the server; rejects if it can't. */
  flush: () => Promise<void>
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** The drawing's past versions, to restore here or as a new Private drawing. */
export function VersionHistorySheet({
  drawingId,
  excalidrawAPI,
  theme,
  flush,
  open,
  onOpenChange,
}: Props) {
  const { data: versions } = useQuery({
    ...versionsQueryOptions(drawingId),
    enabled: open,
  })
  const [picked, setPicked] = useState<string | null>(null)
  // The picked one can be gone after a refetch: only the last ones are kept.
  const selected =
    versions?.find(({ id }) => id === picked)?.id ?? versions?.[0]?.id ?? null

  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const onError = () => toast.error(m.versions_restore_failed())
  const copy = useMutation({
    mutationFn: copyVersion,
    onSuccess: (id) => {
      void queryClient.invalidateQueries(drawingsQueryOptions())
      onOpenChange(false)
      toast.success(m.versions_restored_copy())
      void navigate({ to: "/draw/$id", params: { id } })
    },
    onError,
  })

  const restore = useMutation({
    mutationFn: async (versionId: string) => {
      const version = await queryClient.ensureQueryData(
        versionQueryOptions(versionId),
      )
      if (!version || !excalidrawAPI) throw new Error("Version not found")
      // So that the version kept of the drawing as it is now has every edit.
      await flush()
      await beforeRestore({ data: { drawingId, versionId } })
      const { elements, files } = buildInitialSceneData(version).initialData
      excalidrawAPI.addFiles(Object.values(files ?? {}))
      // An edit like any other: the drawing's writer saves it, others in the
      // drawing get it live, and undo takes it back.
      excalidrawAPI.updateScene({
        elements: withVersion(
          excalidrawAPI.getSceneElementsIncludingDeleted(),
          elements ?? [],
        ),
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      })
    },
    onSuccess: () => {
      onOpenChange(false)
      toast.success(m.versions_restored(), {
        description: m.versions_restored_hint(),
      })
    },
    onError,
  })
  const busy = copy.isPending || restore.isPending

  const formatWhen = new Intl.DateTimeFormat(getLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  })

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{m.versions_title()}</SheetTitle>
          <SheetDescription>
            {m.versions_description({ count: MAX_VERSIONS })}
          </SheetDescription>
        </SheetHeader>
        {versions?.length === 0 && (
          <p className="px-4 text-muted-foreground text-sm">
            {m.versions_empty()}
          </p>
        )}
        {selected && excalidrawAPI && (
          // Remounted per version, so a stale preview never shows while loading.
          <VersionPreview
            key={selected}
            versionId={selected}
            excalidrawAPI={excalidrawAPI}
            theme={theme}
          />
        )}
        <ul className="min-h-0 flex-1 overflow-y-auto px-2">
          {versions?.map((version) => (
            <li key={version.id}>
              <button
                type="button"
                onClick={() => setPicked(version.id)}
                aria-current={version.id === selected}
                className={cn(
                  "flex w-full items-baseline justify-between gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent",
                  version.id === selected && "bg-accent",
                )}
              >
                <span>{formatWhen.format(new Date(version.savedAt))}</span>
                <span className="text-muted-foreground text-xs">
                  {formatAgo(version.savedAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <SheetFooter>
          {selected && (
            <p className="text-muted-foreground text-xs">
              {m.versions_restore_hint()}
            </p>
          )}
          <Button
            variant="primary"
            disabled={!selected || busy}
            onClick={() => selected && restore.mutate(selected)}
          >
            {restore.isPending ? m.versions_restoring() : m.versions_restore()}
          </Button>
          <Button
            disabled={!selected || busy}
            onClick={() => selected && copy.mutate({ data: selected })}
          >
            {copy.isPending
              ? m.versions_restoring()
              : m.versions_restore_copy()}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

function VersionPreview({
  versionId,
  excalidrawAPI,
  theme,
}: {
  versionId: string
  excalidrawAPI: ExcalidrawImperativeAPI
  theme: "light" | "dark"
}) {
  const { data, isError } = useQuery(versionQueryOptions(versionId))
  const containerRef = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!data) return
    let cancelled = false
    const { elements, appState, files } =
      buildInitialSceneData(data).initialData
    exportScene({
      type: "canvas",
      data: {
        elements: getNonDeletedElements(elements ?? []),
        appState: appState ?? undefined,
        // The canvas has the images that are still in the drawing.
        files: { ...excalidrawAPI.getFiles(), ...files },
      },
      config: { theme, maxWidthOrHeight: PREVIEW_PIXELS },
    }).then(
      (canvas) => {
        if (cancelled) return
        canvas.className = "size-full object-contain"
        containerRef.current?.replaceChildren(canvas)
      },
      () => setFailed(true),
    )
    return () => {
      cancelled = true
    }
  }, [data, excalidrawAPI, theme])

  if (isError || failed || data === null)
    return (
      <p className="px-4 text-muted-foreground text-sm">
        {m.versions_preview_failed()}
      </p>
    )
  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={m.versions_preview_label()}
      className="mx-4 aspect-[4/3] shrink-0 overflow-hidden rounded-md border border-border/60"
    />
  )
}
