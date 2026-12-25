import { expect, test } from "vitest"
import { drawingLink, linkedDrawingId, linkedDrawingIds } from "./link"

const HERE = "https://draw.example.com"

test("a link this app makes, or a pasted address, names its drawing", () => {
  expect(linkedDrawingId(drawingLink("a-1"), HERE)).toBe("a-1")
  expect(linkedDrawingId(`${HERE}/draw/a-1/?element=x#y`, HERE)).toBe("a-1")
  // The server doesn't know every address it is reached at.
  expect(linkedDrawingId("https://old.example.com/draw/a-1")).toBe("a-1")
})

test("other links don't", () => {
  for (const link of [
    null,
    7,
    "",
    "/draw",
    "/draw/",
    "/draw/a/b",
    "/share/abc",
    "/drawings",
    "/draw/%2e%2e",
    `/draw/${"x".repeat(65)}`,
    "https://evil.example.com/draw/a-1",
    "//evil.example.com/draw/a-1",
    "javascript:/draw/a-1",
  ])
    expect(linkedDrawingId(link, HERE)).toBeNull()
})

test("a scene lists each linked drawing once, without deleted elements", () => {
  expect(
    linkedDrawingIds([
      { link: "/draw/b" },
      { link: "/draw/a" },
      { link: "/draw/b" },
      { link: "/draw/gone", isDeleted: true },
      {},
    ]),
  ).toEqual(["b", "a"])
})
