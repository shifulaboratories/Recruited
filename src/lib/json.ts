/**
 * JSON.parse, with every U+0000 taken out of every string. Postgres can't keep
 * that character in a text column, so one stray NUL (text copied out of a PDF
 * carries them) would fail the whole save: an applicant's answers lost to a
 * server error, or a tool call refused for a character nobody can see. Every
 * door that parses a body from outside reads it through here.
 */
export function parseJson(text: string): unknown {
  return JSON.parse(text, (_key, value) => (typeof value === "string" && value.includes("\u0000") ? value.replaceAll("\u0000", "") : value));
}
