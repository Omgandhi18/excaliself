const BYTES = 16

/** 128 random bits as hex. `crypto.randomUUID` is missing on plain HTTP pages. */
export const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(BYTES)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("")
