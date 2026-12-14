/**
 * Listing markdown to HTML and to plain text. Pure, and small on purpose: the
 * public apply page imports it, and boards.ts (with every board guide) re-exports it.
 */

/**
 * The markdown Recruited accepts is deliberately small: headings (#, ##, ###),
 * bullet lines (- or *), numbered lines, **bold**, *italic*, [links](url) and
 * paragraphs. That is everything a job board can keep, so writing more would
 * only produce something that does not survive the paste.
 */
export type Block =
  | { kind: "heading"; text: string }
  | { kind: "para"; text: string }
  | { kind: "list"; ordered: boolean; items: string[] };

export function parseMarkdown(md: string): Block[] {
  const blocks: Block[] = [];
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flushPara = () => {
    if (para.length) blocks.push({ kind: "para", text: para.join(" ").trim() });
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push({ kind: "list", ...list });
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flushPara();
      flushList();
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
    if (heading) {
      flushPara();
      flushList();
      blocks.push({ kind: "heading", text: heading[1].trim() });
    } else if (bullet || numbered) {
      flushPara();
      const ordered = !!numbered;
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push((bullet ?? numbered)![1].trim());
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  return blocks;
}

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function inlineHtml(s: string) {
  return escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1<i>$2</i>")
    .replace(/\[(.+?)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>');
}

function inlinePlain(s: string) {
  return s
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1$2")
    .replace(/\[(.+?)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)");
}

export function toHtml(md: string): string {
  return parseMarkdown(md)
    .map((b) => {
      if (b.kind === "heading") return `<p><b>${inlineHtml(b.text)}</b></p>`;
      if (b.kind === "para") return `<p>${inlineHtml(b.text)}</p>`;
      const tag = b.ordered ? "ol" : "ul";
      return `<${tag}>${b.items.map((i) => `<li>${inlineHtml(i)}</li>`).join("")}</${tag}>`;
    })
    .join("\n");
}

/**
 * Plain text for boards whose description field keeps nothing but line breaks.
 * Headings become a line of their own and bullets become "• ", so the
 * structure survives without markup. Rich editors (LinkedIn, Wellfound) get the
 * same text: their editors turn pasted bullets back into lists.
 */
export function toPlain(md: string): string {
  return parseMarkdown(md)
    .map((b) => {
      if (b.kind === "heading") return inlinePlain(b.text);
      if (b.kind === "para") return inlinePlain(b.text);
      return b.items.map((i, n) => `${b.ordered ? `${n + 1}.` : "•"} ${inlinePlain(i)}`).join("\n");
    })
    .join("\n\n");
}

