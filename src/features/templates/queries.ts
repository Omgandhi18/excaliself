import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query"
import { toast } from "sonner"
import { m } from "@/paraglide/messages"
import { getTemplates, removeTemplate, saveAsTemplate } from "./server"

/** Refetched each time the Create dialog opens: teammates' templates land any time. */
export const templatesQueryOptions = () =>
  queryOptions({
    queryKey: ["templates"] as const,
    queryFn: () => getTemplates(),
    staleTime: 0,
  })

export type Template = Awaited<ReturnType<typeof getTemplates>>[number]

export const templatePreviewUrl = (id: string) => `/api/templates/${id}/preview`

/** The "Save as template" action. */
export function useSaveAsTemplate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      beforeSave,
      ...data
    }: {
      drawingId: string
      name: string
      beforeSave?: () => Promise<void>
    }) => {
      await beforeSave?.()
      return saveAsTemplate({ data })
    },
    onSuccess: (saved, { name }) =>
      saved
        ? toast.success(m.templates_saved({ name }))
        : toast.error(m.templates_empty_drawing()),
    onError: () => toast.error(m.templates_save_failed()),
    onSettled: () => queryClient.invalidateQueries(templatesQueryOptions()),
  })
}

export function useRemoveTemplate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: removeTemplate,
    onError: () => toast.error(m.templates_delete_failed()),
    onSettled: () => queryClient.invalidateQueries(templatesQueryOptions()),
  })
}
