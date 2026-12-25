// A drawing as an image file: SVG with its fonts embedded, or PNG.

import { rasterize } from "./png"
import {
  type ExportFile,
  type ExportOptions,
  type FileSource,
  renderSvg,
} from "./svg"
import { drawWithin } from "./time-limit"

/**
 * Longer than a preview gets, as someone waits for it, and a large drawing at
 * full size is more work. Every Room waits too.
 */
const RENDER_LIMIT_MS = 2_000

export type ImageFormat = "svg" | "png"

export type ExportedImage = {
  mimeType: "image/svg+xml" | "image/png"
  data: Buffer
  /** In pixels, scale included. */
  width: number
  height: number
}

/** Null when the drawing has nothing to draw. Throws when it takes too long. */
export async function exportImage(
  elements: readonly Record<string, unknown>[],
  files: FileSource,
  options: Omit<ExportOptions, "target"> & { format: ImageFormat },
): Promise<ExportedImage | null> {
  const draw = (files: FileSource) =>
    drawWithin(RENDER_LIMIT_MS, () =>
      renderSvg(elements, files, { ...options, target: options.format }),
    )
  const rendered =
    typeof files === "function"
      ? await drawWithFiles(draw, files)
      : await draw(files)
  if (!rendered) return null
  const { svg, fontFiles } = rendered
  const width = Math.round(rendered.width)
  const height = Math.round(rendered.height)
  if (options.format === "svg") {
    return {
      mimeType: "image/svg+xml",
      data: Buffer.from(svg),
      width,
      height,
    }
  }
  const png = await rasterize(svg, fontFiles)
  return {
    mimeType: "image/png",
    data: Buffer.from(png.buffer, png.byteOffset, png.byteLength),
    width,
    height,
  }
}

/**
 * The renderer asks for the files once it knows that the drawing isn't empty
 * or too big. What it does after waiting for them has no time limit. So it is
 * stopped there, and starts over with the files at hand.
 */
async function drawWithFiles<T>(
  draw: (files: FileSource) => Promise<T>,
  load: () => Promise<Map<string, ExportFile>>,
): Promise<T> {
  const needsFiles = new Error("Needs its files")
  try {
    return await draw(() => Promise.reject(needsFiles))
  } catch (error) {
    if (error !== needsFiles) throw error
  }
  return draw(await load())
}
