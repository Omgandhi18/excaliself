import { expect, test } from "vitest"
import {
  matchingPeople,
  mentionedPeople,
  splitMentions,
  typedMention,
} from "./mentions"

const people = ["Sam", "Sam Lee", "Zoë (Design)", "Li"].map((name) => ({
  name,
}))
const mentioned = (body: string) =>
  mentionedPeople(body, people).map(({ name }) => name)

test("a name after @ is a mention, and the longest name wins", () => {
  expect(mentioned("@Sam Lee can you look?")).toEqual(["Sam Lee"])
  expect(mentioned("ask @sam, or @Zoë (Design)!")).toEqual([
    "Sam",
    "Zoë (Design)",
  ])
  expect(mentioned("(@Li)\n@Li")).toEqual(["Li"])
})

test("part of a word or an email address is not", () => {
  expect(mentioned("sam@Sam.example, @Lisa, @Samuel, Sam, @@Sam")).toEqual([])
  expect(mentionedPeople("@", [{ name: "" }])).toEqual([])
})

test("the text splits into its mentions and the rest", () => {
  expect(splitMentions("Hi @Sam Lee, hi", ["Sam Lee"])).toEqual([
    { text: "Hi ", mention: false },
    { text: "@Sam Lee", mention: true },
    { text: ", hi", mention: false },
  ])
  expect(splitMentions("@Sam", [])).toEqual([{ text: "@Sam", mention: false }])
})

test("typing @ starts a search that ends with the line", () => {
  expect(typedMention("Hi @")).toBe("")
  expect(typedMention("Hi @Sam L")).toBe("Sam L")
  expect(typedMention("Hi @Sam\n")).toBeNull()
  expect(typedMention("me@example")).toBeNull()
  expect(typedMention("Hi")).toBeNull()
  expect(matchingPeople("le", people)).toEqual([{ name: "Sam Lee" }])
  expect(matchingPeople("", people)).toHaveLength(people.length)
})
