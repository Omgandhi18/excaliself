import { useQuery } from "@tanstack/react-query"
import { File, Trash2 } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import { DangerConfirmDialog } from "@/components/danger-confirm-dialog"
import { useCanEditSpace, useSpaceInfo } from "@/components/space-label"
import {
  type Template,
  templatePreviewUrl,
  templatesQueryOptions,
  useRemoveTemplate,
} from "@/features/templates/queries"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

/**
 * What a new drawing starts from: a blank canvas or a template. Radios, so the
 * arrow keys move between them. Nothing while there are no templates.
 */
export default function TemplatePicker({
  value,
  onChange,
  disabled,
}: {
  value: Template | null
  onChange: (template: Template | null) => void
  disabled: boolean
}) {
  const group = useId()
  const canEditSpace = useCanEditSpace()
  const spaceInfo = useSpaceInfo()
  const { data: templates = [] } = useQuery(templatesQueryOptions())
  if (templates.length === 0) return null
  return (
    <fieldset disabled={disabled} className="px-2 pb-2">
      <legend className="px-1 pb-1.5 text-xs text-muted-foreground">
        {m.templates_start_from()}
      </legend>
      <div className="grid max-h-56 grid-cols-3 gap-2 overflow-y-auto p-1">
        <Choice
          group={group}
          label={m.templates_blank()}
          checked={value === null}
          onPick={() => onChange(null)}
        >
          <File className="h-5 w-5 text-muted-foreground/40" />
        </Choice>
        {templates.map((template) => {
          const { icon: SpaceIcon, label } = spaceInfo(template.space)
          return (
            <Choice
              key={template.id}
              group={group}
              label={template.name}
              note={
                <SpaceIcon
                  role="img"
                  aria-label={label}
                  className="h-3 w-3 shrink-0 text-muted-foreground/60"
                />
              }
              checked={value?.id === template.id}
              onPick={() => onChange(template)}
              action={
                canEditSpace(template.space) && (
                  <DeleteTemplate
                    template={template}
                    onDeleted={() => {
                      if (value?.id === template.id) onChange(null)
                    }}
                  />
                )
              }
            >
              <TemplatePreview id={template.id} />
            </Choice>
          )
        })}
      </div>
    </fieldset>
  )
}

function Choice({
  group,
  label,
  note,
  checked,
  onPick,
  action,
  children,
}: {
  group: string
  label: string
  note?: ReactNode
  checked: boolean
  onPick: () => void
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="group relative min-w-0">
      <label className="block cursor-pointer" title={label}>
        <input
          type="radio"
          name={group}
          checked={checked}
          onChange={onPick}
          className="peer sr-only"
        />
        <span
          className={cn(
            "flex aspect-[4/3] items-center justify-center overflow-hidden rounded-md border bg-card",
            "peer-checked:border-iris peer-checked:ring-1 peer-checked:ring-iris peer-focus-visible:ring-2 peer-focus-visible:ring-iris",
          )}
        >
          {children}
        </span>
        <span className="mt-1 flex items-center gap-1 text-xs">
          <span className="truncate">{label}</span>
          {note}
        </span>
      </label>
      {action}
    </div>
  )
}

function TemplatePreview({ id }: { id: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <File className="h-5 w-5 text-muted-foreground/40" />
  return (
    <img
      src={templatePreviewUrl(id)}
      // The label says which template it is.
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
      // As on the gallery cards: Excalidraw's own dark canvas filter.
      className="h-full w-full object-contain p-1.5 dark:[filter:invert(93%)_hue-rotate(180deg)]"
    />
  )
}

function DeleteTemplate({
  template: { id, name },
  onDeleted,
}: {
  template: Template
  onDeleted: () => void
}) {
  const remove = useRemoveTemplate()
  return (
    <DangerConfirmDialog
      trigger={
        <button
          type="button"
          aria-label={m.templates_delete_named({ name })}
          className="absolute top-1 right-1 rounded bg-background/90 p-1 text-muted-foreground shadow-sm hover:text-destructive focus-visible:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      }
      title={m.templates_delete_title()}
      description={m.templates_delete_description({ name })}
      confirmLabel={m.templates_delete()}
      pendingLabel={m.templates_deleting()}
      onConfirm={async () => {
        await remove.mutateAsync({ data: id })
        onDeleted()
      }}
    />
  )
}
