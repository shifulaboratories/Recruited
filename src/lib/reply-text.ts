/**
 * An applicant's reply, without the history their mail client quoted under
 * it. Pure, so rules.test.mjs checks it. It cuts at the first line that starts
 * a quote ("On … wrote:", "-----Original Message-----", an Outlook "From:"
 * block after a blank line) and drops lines that start with ">". When that
 * leaves nothing, the whole text stays: better too much than an empty reply.
 */

export const MAX_REPLY_CHARS = 20_000;

const QUOTE_START = [
  /^on\b.{0,200}\bwrote:\s*$/i,
  /^-{2,}\s*original message\s*-{2,}\s*$/i,
  /^_{5,}\s*$/,
  /^el\b.{0,200}\bescribió:\s*$/i,
  /^le\b.{0,200}\ba écrit\s*:\s*$/i,
];

export function replyBody(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    // "On Mon, Dec 14, 2026 at 9:00 AM Dana <dana@acme.com>" wrapped onto two lines.
    const joined = i + 1 < lines.length ? `${t} ${lines[i + 1].trim()}` : t;
    if (QUOTE_START.some((r) => r.test(t)) || (/^on\b/i.test(t) && QUOTE_START[0].test(joined))) break;
    if (/^from:\s/i.test(t) && (i === 0 || !lines[i - 1].trim()) && lines.slice(i + 1, i + 5).some((l) => /^(sent|date|to|subject):\s/i.test(l.trim()))) break;
    if (t.startsWith(">")) continue;
    kept.push(line);
  }
  const out = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return (out || text.trim()).slice(0, MAX_REPLY_CHARS);
}
