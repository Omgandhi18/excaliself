import { expect, test, vi } from "vitest"
import { fitOnPage } from "./export-deck"
import { pdfOfPictures } from "./pdf"

// Server functions, which open the database.
vi.mock("@/features/drawings/export", () => ({ downloadFile: vi.fn() }))

const page = (width: number, height: number) => ({
  jpeg: new Uint8Array([0xff, 0xd8, 0x0a, 0x00, 0xff, 0xd9]),
  pixelWidth: width * 2,
  pixelHeight: height * 2,
  width,
  height,
})

/** One character per byte, so an index in the text is a byte offset. */
const textOf = (blob: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.readAsText(blob, "latin1")
  })

test("every object is where the cross-reference table says", async () => {
  const pdf = await textOf(pdfOfPictures([page(1600, 900), page(400, 400)]))
  expect(pdf.startsWith("%PDF-1.4\n")).toBe(true)
  expect(pdf).toContain("/Count 2")
  // Points: three quarters of the CSS size.
  expect(pdf).toContain("/MediaBox [0 0 1200.00 675.00]")
  expect(pdf).toContain("/Width 3200 /Height 1800")

  const table = Number(pdf.match(/startxref\n(\d+)/)?.[1])
  const [, , ...entries] = pdf
    .slice(table)
    .split("trailer")[0]
    .trim()
    .split("\n")
  const offsets = entries.filter((entry) => entry.trim().endsWith("n"))
  expect(offsets).toHaveLength(8)
  offsets.forEach((entry, i) => {
    const offset = Number(entry.slice(0, 10))
    expect(pdf.slice(offset).startsWith(`${i + 1} 0 obj`)).toBe(true)
  })
})

test("a frame bigger than a page may be is scaled to the limit", async () => {
  const pdf = await textOf(pdfOfPictures([page(40_000, 20_000)]))
  expect(pdf).toContain("/MediaBox [0 0 14400.00 7200.00]")
})

test("a slide of another shape is whole and centered on the page", () => {
  expect(
    fitOnPage({ width: 100, height: 100 }, { width: 16, height: 9 }),
  ).toEqual({ x: 3.5, y: 0, w: 9, h: 9 })
})
