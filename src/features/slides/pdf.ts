// A PDF with one JPEG per page. JPEG bytes go into a PDF as they are, so this
// needs no library.

export type PdfPage = {
  jpeg: Uint8Array
  /** The JPEG's own size. */
  pixelWidth: number
  pixelHeight: number
  /** The page's size, in CSS pixels. */
  width: number
  height: number
}

const POINTS_PER_PIXEL = 0.75
/** The largest page side PDF readers must accept, in points. */
const MAX_PAGE_POINTS = 14_400
/** Each page takes three objects, after the catalog and the page list. */
const FIRST_PAGE_OBJECT = 3
const OBJECTS_PER_PAGE = 3

export function pdfOfPictures(pages: readonly PdfPage[]): Blob {
  const encoder = new TextEncoder()
  const parts: Uint8Array<ArrayBuffer>[] = []
  const offsets: number[] = []
  let length = 0
  const write = (part: string | Uint8Array) => {
    const bytes =
      typeof part === "string" ? encoder.encode(part) : new Uint8Array(part)
    parts.push(bytes)
    length += bytes.length
  }
  /** Objects are numbered from 1, in the order they are written. */
  const writeObject = (dictionary: string, stream?: string | Uint8Array) => {
    offsets.push(length)
    write(`${offsets.length} 0 obj\n${dictionary}\n`)
    if (stream !== undefined) {
      write("stream\n")
      write(stream)
      write("\nendstream\n")
    }
    write("endobj\n")
  }

  const pageObject = (index: number) =>
    FIRST_PAGE_OBJECT + index * OBJECTS_PER_PAGE
  const kids = pages.map((_, index) => `${pageObject(index)} 0 R`).join(" ")

  write("%PDF-1.4\n")
  writeObject("<< /Type /Catalog /Pages 2 0 R >>")
  writeObject(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  pages.forEach((page, index) => {
    const scale = Math.min(
      POINTS_PER_PIXEL,
      MAX_PAGE_POINTS / Math.max(page.width, page.height),
    )
    const width = (page.width * scale).toFixed(2)
    const height = (page.height * scale).toFixed(2)
    const id = pageObject(index)
    const draw = `q ${width} 0 0 ${height} 0 0 cm /Slide Do Q`
    writeObject(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents ${id + 1} 0 R /Resources << /XObject << /Slide ${id + 2} 0 R >> >> >>`,
    )
    writeObject(`<< /Length ${draw.length} >>`, draw)
    writeObject(
      `<< /Type /XObject /Subtype /Image /Width ${page.pixelWidth} /Height ${page.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>`,
      page.jpeg,
    )
  })

  const xref = length
  const entries = offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("")
  const size = offsets.length + 1
  write(
    `xref\n0 ${size}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
  )
  return new Blob(parts, { type: "application/pdf" })
}
