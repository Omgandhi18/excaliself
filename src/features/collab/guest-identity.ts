/** The guest's display name, kept only in localStorage; no server-side record. */

import { parseGuestKey } from "@/features/workshop/protocol"
import { randomId } from "@/lib/random-id"
import { guestNameFromSeed } from "./identity"
import { sanitizeName } from "./protocol"

export const GUEST_NAME_STORAGE_KEY = "excaliself:guest-name"

const GUEST_KEY_STORAGE_KEY = "excaliself:guest-key"

type StorageHost = { localStorage?: Storage }

function randomSeed(): number {
  return Math.floor(Math.random() * 0xff_ff_ff_ff)
}

// Chrome throws on the `localStorage` property itself when site data is blocked.
function resolveStorage(host: StorageHost | null | undefined): Storage | null {
  try {
    return host?.localStorage ?? null
  } catch {
    return null
  }
}

/** This browser's guest name, minted on first visit. Works without storage. */
export function getOrCreateGuestName(
  host: StorageHost | null | undefined = globalThis,
): string {
  const storage = resolveStorage(host)

  const stored = readGuestName(storage)
  if (stored) return stored

  const name = guestNameFromSeed(randomSeed())
  writeGuestName(storage, name)
  return name
}

/** Stores a typed name; returns it sanitized, or null if nothing usable is left. */
export function rememberGuestName(
  name: string,
  host: StorageHost | null | undefined = globalThis,
): string | null {
  const sanitized = sanitizeName(name)
  if (!sanitized) return null

  writeGuestName(resolveStorage(host), sanitized)
  return sanitized
}

function writeGuestName(storage: Storage | null, name: string) {
  try {
    storage?.setItem(GUEST_NAME_STORAGE_KEY, name)
  } catch {
    // Unwritable storage: the name lasts this page load.
  }
}

function readGuestName(storage: Storage | null): string | null {
  try {
    return sanitizeName(storage?.getItem(GUEST_NAME_STORAGE_KEY))
  } catch {
    return null
  }
}

let keyWithoutStorage: string | undefined

/**
 * A secret this browser tells the Room and nobody else, so a guest finds their
 * workshop notes and votes again after a reconnect. Without storage it lasts
 * this page load.
 */
export function getGuestKey(
  host: StorageHost | null | undefined = globalThis,
): string {
  const storage = resolveStorage(host)
  try {
    const stored = parseGuestKey(storage?.getItem(GUEST_KEY_STORAGE_KEY))
    if (stored) return stored
  } catch {
    // Unreadable storage: as if there were none.
  }
  keyWithoutStorage ??= randomId()
  try {
    storage?.setItem(GUEST_KEY_STORAGE_KEY, keyWithoutStorage)
  } catch {
    // Unwritable storage: see above.
  }
  return keyWithoutStorage
}
