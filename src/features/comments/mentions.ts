// "@Name" in a comment. The text is all there is to it: whoever writes one, in
// the app or through an AI client, mentions the member by their name.

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** Matches "@" with any of the names, the longest first: "@Sam Lee" is not "@Sam". */
function mentionPattern(names: readonly string[]): RegExp | null {
  const choices = [...new Set(names)]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
  if (choices.length === 0) return null
  // Not inside an email address or a longer word.
  return new RegExp(
    `(?<![\\p{L}\\p{N}_@])@(${choices.join("|")})(?![\\p{L}\\p{N}_])`,
    "giu",
  )
}

/**
 * The people a comment mentions, among `people`.
 *
 * shortcut: two members with the same name are both mentioned. Give a mention
 * an id in the text if that ever bothers someone.
 */
export function mentionedPeople<Person extends { name: string }>(
  body: string,
  people: readonly Person[],
): Person[] {
  const pattern = mentionPattern(people.map(({ name }) => name))
  if (!pattern) return []
  const found = new Set(
    Array.from(body.matchAll(pattern), ([, name]) => name.toLowerCase()),
  )
  return people.filter(({ name }) => found.has(name.toLowerCase()))
}

/** A comment's text in parts, each a mention of one of `names` or not. */
export function splitMentions(
  body: string,
  names: readonly string[],
): { text: string; mention: boolean }[] {
  const pattern = mentionPattern(names)
  if (!pattern) return [{ text: body, mention: false }]
  const parts: { text: string; mention: boolean }[] = []
  let from = 0
  for (const match of body.matchAll(pattern)) {
    if (match.index > from)
      parts.push({ text: body.slice(from, match.index), mention: false })
    parts.push({ text: match[0], mention: true })
    from = match.index + match[0].length
  }
  if (from < body.length) parts.push({ text: body.slice(from), mention: false })
  return parts
}

/** A name typed after "@" can hold spaces, but not go on for ever. */
const TYPED_MENTION = /(?:^|[^\p{L}\p{N}_@])@([^\s@][^@\n]{0,40})?$/u

/** What the writer typed after the "@" before the caret; null without one. */
export function typedMention(beforeCaret: string): string | null {
  const match = TYPED_MENTION.exec(beforeCaret)
  return match ? (match[1] ?? "") : null
}

/** The people whose name, or a word in it, starts with what was typed. */
export function matchingPeople<Person extends { name: string }>(
  typed: string,
  people: readonly Person[],
): Person[] {
  const needle = typed.toLowerCase()
  return people.filter(({ name }) => {
    const text = name.toLowerCase()
    return text.startsWith(needle) || text.includes(` ${needle}`)
  })
}
