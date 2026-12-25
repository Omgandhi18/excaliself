// Turns the deck into a PDF or a PowerPoint file, one picture per slide.

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { downloadFile } from "@/features/drawings/export"
import { safeFileName } from "@/features/drawings/file-name"
import { pdfOfPictures } from "./pdf"
import { type SlidePicture, slidePicture } from "./render"
import type { Slide } from "./slides"

export type DeckFormat = "pdf" | "pptx"

const PPTX_WIDTH_INCHES = 10
const PPTX_LAYOUT = "SLIDES"

async function toPdf(pictures: SlidePicture[]): Promise<Blob> {
  return pdfOfPictures(
    await Promise.all(
      pictures.map(async ({ jpeg, width, height }) => {
        const bitmap = await createImageBitmap(jpeg)
        const { width: pixelWidth, height: pixelHeight } = bitmap
        bitmap.close()
        return {
          jpeg: new Uint8Array(await jpeg.arrayBuffer()),
          pixelWidth,
          pixelHeight,
          width,
          height,
        }
      }),
    ),
  )
}

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

/** Where a slide goes on a page of another shape: whole, and centered. */
export function fitOnPage(
  slide: { width: number; height: number },
  page: { width: number; height: number },
) {
  const scale = Math.min(page.width / slide.width, page.height / slide.height)
  const w = slide.width * scale
  const h = slide.height * scale
  return { x: (page.width - w) / 2, y: (page.height - h) / 2, w, h }
}

async function toPptx(pictures: SlidePicture[]): Promise<Blob> {
  // Lazy: big, and only this needs it.
  const { default: PptxGenJS } = await import("pptxgenjs")
  const deck = new PptxGenJS()
  // One size for the whole file, so the first slide sets it.
  const [first] = pictures
  const page = {
    width: PPTX_WIDTH_INCHES,
    height: (PPTX_WIDTH_INCHES * first.height) / first.width,
  }
  deck.defineLayout({ name: PPTX_LAYOUT, ...page })
  deck.layout = PPTX_LAYOUT
  for (const picture of pictures) {
    const slide = deck.addSlide()
    slide.addImage({
      data: await toDataUrl(picture.jpeg),
      ...fitOnPage(picture, page),
    })
    if (picture.notes) slide.addNotes(picture.notes)
  }
  return (await deck.write({ outputType: "blob" })) as Blob
}

/** Downloads the slides that are not skipped as one file. */
export async function exportDeck(
  api: ExcalidrawImperativeAPI,
  slides: readonly Slide[],
  format: DeckFormat,
  drawingName: string,
) {
  const pictures: SlidePicture[] = []
  // One by one: each is a large canvas, and a phone runs out of memory.
  for (const slide of slides) {
    const picture = await slidePicture(api, slide)
    if (picture) pictures.push(picture)
  }
  if (pictures.length === 0) throw new Error("No slides to export")
  const blob = await (format === "pdf" ? toPdf(pictures) : toPptx(pictures))
  downloadFile(new File([blob], `${safeFileName(drawingName)}.${format}`))
}
