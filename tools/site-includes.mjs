#!/usr/bin/env node
/**
 * Fills the landing page's shared pieces into every page of _site/ (run by
 * tools/build-site.sh after it copies site/). A page says where each goes with
 * a marker: <!-- @head -->, <!-- @icons -->, <!-- @nav -->, <!-- @foot -->.
 * The pieces live in site/_partials/, so the nav and footer have one copy.
 *
 * <!-- @analytics --> (inside the head piece) becomes the Cloudflare Web
 * Analytics beacon when site/analytics.json has a token, and nothing when it
 * doesn't. That beacon sets no cookies and records no personal data, which
 * is why the site needs no consent banner.
 *
 * Plain Node with no dependencies, because the Pages workflow installs none.
 */
import { readFileSync, writeFileSync, readdirSync, statSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] || "_site";
const parts = join(dir, "_partials");
const piece = (n) => readFileSync(join(parts, `${n}.html`), "utf8").trimEnd();
const { cloudflareToken = "" } = JSON.parse(readFileSync(join(dir, "analytics.json"), "utf8"));
const beacon = cloudflareToken
  ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='${JSON.stringify({ token: cloudflareToken })}'></script>`
  : "";
const fill = {
  head: piece("head").replace("<!-- @analytics -->", beacon),
  icons: piece("icons"),
  nav: piece("nav"),
  foot: piece("foot"),
};

function walk(d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) { if (n !== "_partials") walk(p); continue; }
    if (!n.endsWith(".html")) continue;
    let html = readFileSync(p, "utf8");
    for (const [k, v] of Object.entries(fill)) html = html.replaceAll(`<!-- @${k} -->`, v);
    const left = html.match(/<!-- @[a-z]+ -->/);
    if (left) throw new Error(`${p}: unknown marker ${left[0]}`);
    writeFileSync(p, html);
  }
}
walk(dir);
rmSync(parts, { recursive: true, force: true });
rmSync(join(dir, "analytics.json"), { force: true });
console.log(`Filled the shared pieces into ${dir}/`);
