import { afterEach, expect, it, vi } from "vitest"
import { type CallRoom, canCall } from "./CallButton"

const room = (isGuest: boolean, canEdit: boolean) =>
  ({ self: { isGuest }, canEdit }) as CallRoom

afterEach(() => vi.unstubAllGlobals())

it("offers calls over HTTPS to members and guests who can edit", () => {
  vi.stubGlobal("isSecureContext", true)
  expect(canCall(room(false, false))).toBe(true)
  expect(canCall(room(true, true))).toBe(true)
  expect(canCall(room(true, false))).toBe(false)
})

it("offers no calls on plain HTTP", () => {
  vi.stubGlobal("isSecureContext", false)
  expect(canCall(room(false, true))).toBe(false)
})
