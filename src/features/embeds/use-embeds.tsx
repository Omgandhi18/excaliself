import { newEmbeddableElement } from "@excalidraw/element"
import { MainMenu } from "@excalidraw/excalidraw"
import type { ExcalidrawEmbeddableElement } from "@excalidraw/excalidraw/element/types"
import type {
  AppState,
  ExcalidrawImperativeAPI,
  ExcalidrawProps,
} from "@excalidraw/excalidraw/types"
import { useLoaderData } from "@tanstack/react-router"
import { CodeXmlIcon, PencilIcon } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { linkedDrawingId } from "@/features/drawing-links/link"
import { CARD_SIZE } from "@/features/gitlab/link"
import { m } from "@/paraglide/messages"
import { EmbedDialog } from "./EmbedDialog"
import { embedRenderer } from "./EmbedFrame"
import { copyEmbedLinks, HTML_LINK, readHtml } from "./model"
import { saveEmbed } from "./scene"
import { embedPolicy } from "./website"

type Embed = ExcalidrawEmbeddableElement

const gitlabCard = (link: string) =>
  newEmbeddableElement({
    type: "embeddable",
    x: 0,
    y: 0,
    ...CARD_SIZE,
    roughness: 0,
    link,
  })

export function useEmbeds(
  api: ExcalidrawImperativeAPI | null,
  readOnly: boolean,
  {
    openDrawing,
    isGuest = false,
  }: {
    /** Opens a drawing an element links to. */
    openDrawing?: (id: string, newTab: boolean) => void
    /** On a share link, where GitLab cards stay closed. */
    isGuest?: boolean
  } = {},
) {
  const canvasRef = useRef<HTMLDivElement>(null)
  const [dialog, setDialog] = useState<Embed | "new">()
  const [selectedId, setSelectedId] = useState<string>()
  const origins = useLoaderData({
    from: "__root__",
    select: (data) => data.embedOrigins,
  })
  const gitlabCards = useLoaderData({
    from: "__root__",
    select: (data) => data.gitlabCards,
  })
  const policy = useMemo(
    () => embedPolicy(origins, gitlabCards),
    [origins, gitlabCards],
  )
  const props = useMemo(
    () =>
      ({
        validateEmbeddable: policy.validateEmbeddable,
        renderEmbeddable: embedRenderer(policy, api, isGuest),
        onPaste(data) {
          const link = data.text?.trim() ?? ""
          // Excalidraw would make it a web embed, far too large for a card.
          if (policy.isGitLabCard(link)) data.elements = [gitlabCard(link)]
          return true
        },
        onDuplicate(next, _, { duplicateElements, origIdToDuplicateId }) {
          if (
            ![...duplicateElements.values()].some((el) => el.link === HTML_LINK)
          )
            return
          // Keep links to screens outside the selection in the same drawing.
          const available = new Set(
            next
              .filter((el) => !el.isDeleted && readHtml(el))
              .map((el) => el.id),
          )
          const destination = (id: string) => {
            const to = origIdToDuplicateId.get(id) ?? id
            return available.has(to) ? to : undefined
          }
          return next.map((el) =>
            duplicateElements.has(el.id) ? copyEmbedLinks(el, destination) : el,
          )
        },
        onLinkOpen(element, event) {
          if (element.type === "embeddable" && element.link === HTML_LINK) {
            event.preventDefault()
            if (
              !readOnly &&
              !element.locked &&
              !api?.getAppState().viewModeEnabled
            )
              setDialog(element)
            return
          }
          const id = linkedDrawingId(element.link, location.origin)
          // One to a place in a drawing stays the browser's to open.
          if (!id || element.link?.includes("?") || !openDrawing) return
          event.preventDefault()
          const { ctrlKey, metaKey } = event.detail.nativeEvent
          openDrawing(id, ctrlKey || metaKey)
        },
      }) satisfies ExcalidrawProps,
    [policy, api, readOnly, openDrawing, isGuest],
  )
  const editableEmbed = useCallback(
    (id: string | undefined): Embed | undefined => {
      const el = id && api?.getSceneElementsMapIncludingDeleted().get(id)
      return el &&
        el.type === "embeddable" &&
        !el.isDeleted &&
        !el.locked &&
        policy.validateEmbeddable(el.link ?? "") &&
        // Excalidraw's own link box changes a card's link.
        !policy.isGitLabCard(el.link ?? "")
        ? el
        : undefined
    },
    [api, policy],
  )
  useEffect(() => {
    if (!api || readOnly) return
    let ids: AppState["selectedElementIds"] | undefined
    let onlyId: string | undefined
    // Runs for every frame of a drag or a pan. Only the id is state, as each
    // edit from the Room replaces the element.
    return api.onChange((_, state) => {
      if (state.viewModeEnabled) {
        setSelectedId(undefined)
        return
      }
      // Use the same chooser from the built-in toolbar and from the menu.
      // Opening it before placement avoids creating an empty, undoable box.
      if (state.activeTool.type === "embeddable") {
        api.setActiveTool({ type: "selection" })
        setDialog("new")
        return
      }
      // The same object until the selection changes.
      if (state.selectedElementIds !== ids) {
        ids = state.selectedElementIds
        const [first, second] = Object.keys(ids)
        onlyId = second === undefined ? first : undefined
      }
      const el = editableEmbed(onlyId)
      setSelectedId(el?.id)
      if (el && state.showHyperlinkPopup === "editor") {
        api.updateScene({ appState: { showHyperlinkPopup: false } })
        setDialog(el)
      }
    })
  }, [api, readOnly, editableEmbed])
  const original = dialog === "new" ? undefined : dialog
  function close() {
    setDialog(undefined)
    requestAnimationFrame(() =>
      canvasRef.current
        ?.querySelector<HTMLElement>(".excalidraw")
        ?.focus({ preventScroll: true }),
    )
  }
  // Stable, so the canvas's memoized menu can hold it.
  const menu = useMemo(
    () =>
      !readOnly && (
        <MainMenu.Item
          icon={<CodeXmlIcon className="size-4" />}
          onSelect={() => setDialog("new")}
        >
          {m.embed_add()}
        </MainMenu.Item>
      ),
    [readOnly],
  )
  return {
    props,
    canvasRef,
    menu,
    controls:
      !readOnly &&
      api &&
      (dialog ? (
        <EmbedDialog
          api={api}
          policy={policy}
          original={original}
          close={close}
          save={(content) => {
            if (!saveEmbed(api, content, original)) return false
            close()
            return true
          }}
        />
      ) : (
        selectedId && (
          <Button
            className="absolute bottom-16 left-1/2 z-10 -translate-x-1/2 [.excalidraw:has(.App-bottom-bar)~&]:bottom-[calc(7.5rem+env(safe-area-inset-bottom))]"
            size="sm"
            onClick={() => setDialog(editableEmbed(selectedId))}
          >
            <PencilIcon />
            {m.embed_edit()}
          </Button>
        )
      )),
  }
}
