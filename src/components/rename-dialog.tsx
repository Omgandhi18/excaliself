import { Pencil } from "lucide-react"
import { NameDialog } from "@/components/name-dialog"
import { useRenameDrawing } from "@/features/drawings/mutations"
import { useRenameFolder } from "@/features/folders/mutations"
import { m } from "@/paraglide/messages"

export type RenameTarget = {
  kind: "drawing" | "folder"
  id: string
  name: string
}

type RenameDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: RenameTarget
}

/**
 * The standard rename dialog (spec §4.1): list surfaces like the palette are
 * never forms, so their Rename rows close into this. Saving is optimistic —
 * the dialog closes immediately; the mutation rolls the cache back and shows
 * an error toast on failure.
 */
export function RenameDialog({
  open,
  onOpenChange,
  target,
}: RenameDialogProps) {
  const renameDrawingMutation = useRenameDrawing()
  const renameFolderMutation = useRenameFolder()

  const submit = (name: string) => {
    if (name === target.name) return
    if (target.kind === "drawing") {
      renameDrawingMutation.mutate({
        data: { id: target.id, updateData: { name } },
      })
    } else {
      renameFolderMutation.mutate({ data: { id: target.id, name } })
    }
  }

  const isDrawing = target.kind === "drawing"
  return (
    <NameDialog
      open={open}
      onOpenChange={onOpenChange}
      icon={Pencil}
      initialName={target.name}
      title={isDrawing ? m.rename_drawing_title() : m.rename_folder_title()}
      placeholder={
        isDrawing
          ? m.rename_drawing_placeholder()
          : m.rename_folder_placeholder()
      }
      hint={m.rename_hint}
      submitLabel={m.drawings_action_rename()}
      onSubmit={submit}
    />
  )
}
