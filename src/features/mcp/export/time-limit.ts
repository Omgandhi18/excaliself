// Drawing blocks the server, Rooms included, and a small scene can ask for
// endless work: one huge hatched shape is millions of lines.

import { runInNewContext } from "node:vm"
import { fontFilesFor } from "./fonts"

export class DrawingTooHeavyError extends Error {
  constructor() {
    super(
      "This drawing takes too long to draw. Look for a very large shape with a hatched or dotted fill, and make it smaller or its fill solid.",
    )
  }
}

/**
 * Runs `render`, and stops it when it takes longer than the limit. Only its
 * first run counts, up to the first await, so what it needs must be loaded.
 */
export async function drawWithin<T>(
  limitMs: number,
  render: () => Promise<T>,
): Promise<T> {
  // Builds the fonts' index, which every export shares, on the first call.
  // Stopped halfway, it would lack fonts until the server restarts.
  fontFilesFor(new Map([[5, " "]]), "svg")
  let rendered: Promise<T>
  try {
    // Only `vm` can stop running code.
    rendered = runInNewContext("render()", { render }, { timeout: limitMs })
  } catch (error) {
    // From another realm, so not an instance of this one's Error.
    const { code } = error as { code?: unknown }
    throw code === "ERR_SCRIPT_EXECUTION_TIMEOUT"
      ? new DrawingTooHeavyError()
      : error
  }
  return rendered
}
