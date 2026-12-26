import { LayoutTemplate } from "lucide-react"
import { NameDialog } from "@/components/name-dialog"
import { useSaveAsTemplate } from "@/features/templates/queries"
import { m } from "@/paraglide/messages"
import type { SaveTemplateProps } from "./save-template"

/** Asks what to call the template a drawing is saved as. */
export default function SaveTemplateDialog({
  open,
  onOpenChange,
  drawing,
  beforeSave,
}: SaveTemplateProps) {
  const save = useSaveAsTemplate()
  return (
    <NameDialog
      open={open}
      onOpenChange={onOpenChange}
      icon={LayoutTemplate}
      initialName={drawing.name}
      title={m.templates_save()}
      placeholder={m.templates_name_placeholder()}
      hint={m.templates_save_hint}
      submitLabel={m.templates_save()}
      onSubmit={(name) =>
        save.mutate({ drawingId: drawing.id, name, beforeSave })
      }
    />
  )
}
