#!/usr/bin/env node
/**
 * Renders the manual in docs/ into _site/docs/, so recruited.tools/docs/ serves it
 * from GitHub Pages with the landing page, with no docs host to sign up for. The
 * same .mdx files stay valid for Mintlify (docs.json) if that's ever published.
 *
 *   node tools/build-docs.mjs            (run by tools/build-site.sh)
 *
 * No dependencies, on purpose: the site workflow runs without npm ci. It knows
 * exactly the markdown the manual uses, and nothing more: frontmatter, headings,
 * paragraphs, lists, fenced code, tables, blockquotes, inline code, bold, italic,
 * links, and the Mintlify components Steps, Step, CardGroup and Card. Anything
 * else it meets in a tag is dropped, so a new component shows up as missing text
 * here rather than as broken markup; add it below when you use one.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "_site", "docs");
const config = JSON.parse(fs.readFileSync(path.join(root, "docs", "docs.json"), "utf8"));

/** docs/<page>.mdx, or .md where a page is plain markdown. */
const source = (p) => {
  const mdx = path.join(root, "docs", `${p}.mdx`);
  return fs.readFileSync(fs.existsSync(mdx) ? mdx : path.join(root, "docs", `${p}.md`), "utf8");
};

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slugify = (s) => s.toLowerCase().replace(/<[^>]+>/g, "").replace(/[`*]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** A link inside the manual: /connect or /tools/jobs#x becomes /docs/connect/ or /docs/tools/jobs/#x. */
function href(url) {
  if (/^(https?:|mailto:|#)/.test(url)) return url;
  const [p, hash] = url.split("#");
  const page = p.replace(/^\.?\//, "").replace(/\.mdx?$/, "").replace(/\/$/, "");
  return `/docs/${page ? `${page}/` : ""}${hash ? `#${hash}` : ""}`;
}

function inline(s) {
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = esc(s)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => `<a href="${esc(href(u.replace(/&amp;/g, "&")))}">${t}</a>`)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*(?!\s)(.+?)\*(?!\w)/g, "$1<em>$2</em>")
    .replace(/(^|[^_\w])_(?!\s)(.+?)_(?!\w)/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[Number(i)])}</code>`);
}

const attr = (tag, name) => new RegExp(`${name}=(?:"([^"]*)"|\\{(\\d+)\\})`).exec(tag)?.slice(1).find((x) => x !== undefined);

function render(md) {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const html = [];
  const toc = [];
  let i = 0;
  let para = [];
  const flush = () => {
    if (para.length) html.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
  };
  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line) {
      flush();
      i++;
      continue;
    }
    // MDX comments and components.
    if (/^\{\/\*.*\*\/\}$/.test(line)) {
      i++;
      continue;
    }
    if (/^<\/?(Steps|CardGroup)\b[^>]*>$/.test(line)) {
      flush();
      if (line.startsWith("<Steps")) html.push('<ol class="steps">');
      else if (line.startsWith("</Steps")) html.push("</ol>");
      else if (line.startsWith("<CardGroup")) html.push('<div class="cards">');
      else html.push("</div>");
      i++;
      continue;
    }
    if (line.startsWith("<Card")) {
      flush();
      let tag = line;
      while (!tag.includes("</Card>") && i + 1 < lines.length) tag += " " + lines[++i].trim();
      const body = /<Card[^>]*>([\s\S]*)<\/Card>/.exec(tag)?.[1] ?? "";
      html.push(`<a class="card" href="${esc(href(attr(tag, "href") ?? "#"))}"><strong>${esc(attr(tag, "title") ?? "")}</strong><span>${inline(body.trim())}</span></a>`);
      i++;
      continue;
    }
    if (line.startsWith("<Step")) {
      flush();
      const title = attr(line, "title") ?? "";
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("</Step>")) body.push(lines[i++]);
      html.push(`<li><h3>${inline(title)}</h3>${render(body.map((l) => l.replace(/^ {0,4}/, "")).join("\n")).html}</li>`);
      i++;
      continue;
    }
    // Fenced code.
    if (line.startsWith("```")) {
      flush();
      const lang = line.slice(3).trim().split(/\s/)[0];
      const code = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) code.push(lines[i++]);
      html.push(`<pre${lang ? ` data-lang="${esc(lang)}"` : ""}><code>${esc(code.join("\n"))}</code></pre>`);
      i++;
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      const level = Math.max(2, h[1].length);
      const id = slugify(h[2]);
      if (level <= 3) toc.push({ level, id, text: h[2] });
      html.push(`<h${level} id="${id}">${inline(h[2])}</h${level}>`);
      i++;
      continue;
    }
    // Tables.
    if (line.startsWith("|") && /^\|[\s:|-]+\|$/.test(lines[i + 1]?.trim() ?? "")) {
      flush();
      const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(cells(lines[i++]));
      html.push(
        `<div class="table"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table></div>`,
      );
      continue;
    }
    if (line.startsWith(">")) {
      flush();
      const quote = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) quote.push(lines[i++].trim().replace(/^>\s?/, ""));
      html.push(`<blockquote>${render(quote.join("\n")).html}</blockquote>`);
      continue;
    }
    // Lists, with continuation lines indented under an item.
    const item = /^(\s*)([-*]|\d+[.)])\s+(.*)$/.exec(raw);
    if (item) {
      flush();
      const ordered = /\d/.test(item[2]);
      const items = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (m && /\d/.test(m[2]) === ordered && m[1].length === item[1].length) items.push([m[3]]);
        else if (lines[i].trim() && /^\s+/.test(lines[i]) && items.length) items[items.length - 1].push(lines[i].trim());
        else break;
        i++;
      }
      html.push(`<${ordered ? "ol" : "ul"}>${items.map((it) => `<li>${inline(it.join(" "))}</li>`).join("")}</${ordered ? "ol" : "ul"}>`);
      continue;
    }
    if (/^<[a-z]/.test(line)) {
      i++;
      continue;
    }
    para.push(line);
    i++;
  }
  flush();
  return { html: html.join("\n"), toc };
}

function frontmatter(src) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(src);
  const meta = {};
  if (m) for (const l of m[1].split("\n")) {
    const kv = /^(\w+):\s*"?(.*?)"?$/.exec(l);
    if (kv) meta[kv[1]] = kv[2];
  }
  return { meta, body: m ? src.slice(m[0].length) : src };
}

const groups = config.navigation.tabs.flatMap((t) => t.groups);
const pages = groups.flatMap((g) => g.pages);
const meta = Object.fromEntries(pages.map((p) => [p, frontmatter(source(p)).meta]));

function nav(current) {
  return groups
    .map(
      (g) =>
        `<p class="nav-h">${esc(g.group)}</p>${g.pages
          .map((p) => `<a href="/docs/${p === "index" ? "" : `${p}/`}"${p === current ? ' aria-current="page"' : ""}>${esc(meta[p].sidebarTitle || meta[p].title)}</a>`)
          .join("")}`,
    )
    .join("");
}

function page(p) {
  const { meta: m, body } = frontmatter(source(p));
  const { html } = render(body);
  const title = m.title === "Recruited" ? "The Recruited manual" : `${m.title} · Recruited`;
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(m.description ?? "")}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400;14..32,500;14..32,600;14..32,700&family=JetBrains+Mono:wght@400;500&display=swap">
<link rel="stylesheet" href="/docs.css">
<script>try{if(localStorage.getItem("rt-theme")==="light")document.documentElement.setAttribute("data-theme","light")}catch(e){}</script>
</head>
<body>
<header class="top"><a class="brand" href="/">Recruited</a><span>Manual</span><a class="top-link" href="https://github.com/shifulaboratories/Recruited">GitHub</a></header>
<div class="layout">
<nav class="side" aria-label="Manual">${nav(p)}</nav>
<main class="doc">
<h1>${esc(m.title === "Recruited" ? "Recruited" : m.title)}</h1>
${m.description ? `<p class="lede">${inline(m.description)}</p>` : ""}
${html}
<p class="edit"><a href="https://github.com/shifulaboratories/Recruited/blob/main/docs/${p}${fs.existsSync(path.join(root, "docs", `${p}.mdx`)) ? ".mdx" : ".md"}">Edit this page on GitHub</a></p>
</main>
</div>
</body>
</html>
`;
}

fs.mkdirSync(out, { recursive: true });
for (const p of pages) {
  const dir = p === "index" ? out : path.join(out, p);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), page(p));
}
// The privacy policy also lives at the short address the connector directory and the footer link to.
fs.mkdirSync(path.join(root, "_site", "privacy"), { recursive: true });
fs.writeFileSync(path.join(root, "_site", "privacy", "index.html"), page("privacy-policy"));
console.log(`Rendered ${pages.length} manual pages into _site/docs/, and the privacy policy at /privacy/.`);
