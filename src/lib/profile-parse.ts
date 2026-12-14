/**
 * Pull a name, an email, a phone number and links out of pasted resume or
 * LinkedIn profile text, to fill the Add someone form for a person to check.
 * Pure, and deliberately modest: it only proposes what it can see in the
 * text, never guesses an email from a name, and anything it can't find stays
 * empty. The person reviews every field before anything is saved.
 */
export type ParsedProfile = { name: string; email: string; phone: string; links: string[] };

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const URL_RE = /\b(?:https?:\/\/)?(?:www\.)?(?:linkedin\.com\/in\/[\w%-]+\/?|github\.com\/[\w-]+\/?|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|io|dev|me|net|org|co|ph|app|design|page|site)\/[^\s,;)]*|https?:\/\/[^\s,;)]+)/gi;
const PHONE = /(?:\+?\d[\d\s().-]{6,}\d)/;
const NOT_A_NAME = /\b(resume|curriculum|vitae|cv|profile|summary|experience|contact|about|linkedin|page|email|phone)\b/i;

function cleanUrl(u: string) {
  const t = u.replace(/[.,;:]+$/, "");
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

export function parseProfile(text: string): ParsedProfile {
  const src = text.slice(0, 20_000);
  const email = src.match(EMAIL)?.[0].toLowerCase() ?? "";
  // A phone number has 7 to 15 digits; dates and years in a resume have fewer, and ids more.
  let phone = "";
  for (const m of src.matchAll(new RegExp(PHONE, "g"))) {
    const digits = m[0].replace(/\D/g, "");
    if (digits.length >= 7 && digits.length <= 15 && !/^(19|20)\d{2}\D+(19|20)\d{2}$/.test(m[0].trim())) {
      phone = m[0].trim();
      break;
    }
  }
  const links = Array.from(new Set((src.match(URL_RE) ?? []).filter((u) => !u.includes("@")).map(cleanUrl))).slice(0, 5);
  // The name is usually the first short line of words: two to four, letters only, not a heading.
  let name = "";
  for (const raw of src.split(/\r?\n/).slice(0, 12)) {
    const line = raw.replace(/[|•·]/g, " ").replace(/\s+/g, " ").trim();
    if (!line || line.length > 50 || EMAIL.test(line) || /\d/.test(line) || /https?:|www\.|\.com/i.test(line) || NOT_A_NAME.test(line)) continue;
    const words = line.split(" ");
    if (words.length >= 2 && words.length <= 4 && words.every((w) => /^[\p{L}][\p{L}'.-]*$/u.test(w))) {
      name = words.map((w) => (w === w.toUpperCase() && w.length > 1 ? w[0] + w.slice(1).toLowerCase() : w)).join(" ");
      break;
    }
  }
  return { name, email, phone, links };
}
