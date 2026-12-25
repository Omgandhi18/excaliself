import { lazy, Suspense } from "react"
import { useOpenedOnce } from "@/hooks/use-opened-once"

const Dialog = lazy(() => import("./save-template-dialog"))

export type SaveTemplateProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  drawing: { id: string; name: string }
  /** Flushes the open canvas's last solo save, so the template has it. */
  beforeSave?: () => Promise<void>
}

/** The "Save as template" dialog, loaded when it first opens: every row has one. */
export function SaveTemplate(props: SaveTemplateProps) {
  const mounted = useOpenedOnce(props.open)
  if (!mounted) return null
  return (
    <Suspense fallback={null}>
      <Dialog {...props} />
    </Suspense>
  )
}
