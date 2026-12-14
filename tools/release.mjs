/**
 * Cutting a release, in one command, so it happens often enough that the image
 * never lags main by weeks.
 *
 *   node tools/release.mjs 0.3.0          move Unreleased into "## 0.3.0 — <today>",
 *                                         set package.json and package-lock.json to 0.3.0
 *   node tools/release.mjs --notes 0.3.0  print that release's section (the GitHub
 *                                         release's body, in .github/workflows/release.yml)
 *   node tools/release.mjs --pending      print how many entries wait under Unreleased
 *
 * After the first form: commit "Release 0.3.0", merge to main, then tag the merge
 * `v0.3.0` and push the tag. The tag publishes the image (image.yml) and the GitHub
 * release (release.yml), and every instance's Settings, Health says it's out.
 *
 * The parsing is exported for tools/rules.test.mjs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The changelog's sections, in file order: { heading, version, body }. version is null for Unreleased. */
export function sections(text) {
  const out = [];
  const lines = text.split("\n");
  let cur = null;
  for (const line of lines) {
    const m = /^## (.+)$/.exec(line);
    if (m) {
      cur = { heading: m[1].trim(), version: /^(\d+\.\d+\.\d+)\b/.exec(m[1].trim())?.[1] ?? null, body: [] };
      out.push(cur);
    } else if (cur) cur.body.push(line);
  }
  return out.map((s) => ({ ...s, body: s.body.join("\n").trim() }));
}

/** Entries waiting under Unreleased: lines that start a bullet. */
export function pending(text) {
  const u = sections(text).find((s) => /^unreleased$/i.test(s.heading));
  return u ? u.body.split("\n").filter((l) => /^- /.test(l)).length : 0;
}

/** The changelog with Unreleased moved under a dated heading for `version`, and an empty Unreleased above it. */
export function cut(text, version, date = new Date()) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`"${version}" isn't a version like 0.3.0.`);
  if (sections(text).some((s) => s.version === version)) throw new Error(`The changelog already has ${version}.`);
  if (!pending(text)) throw new Error("Nothing waits under Unreleased, so there's nothing to release.");
  const heading = `## ${version} — ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
  return text.replace(/^## Unreleased[ \t]*$/m, `## Unreleased\n\n${heading}`);
}

function main(argv) {
  const file = path.join(root, "CHANGELOG.md");
  const text = fs.readFileSync(file, "utf8");
  if (argv[0] === "--pending") {
    console.log(pending(text));
    return;
  }
  if (argv[0] === "--notes") {
    const s = sections(text).find((x) => x.version === argv[1]);
    if (!s) throw new Error(`No section for ${argv[1]} in CHANGELOG.md.`);
    console.log(s.body);
    return;
  }
  const version = argv[0];
  fs.writeFileSync(file, cut(text, version));
  for (const name of ["package.json", "package-lock.json"]) {
    const p = path.join(root, name);
    const json = JSON.parse(fs.readFileSync(p, "utf8"));
    json.version = version;
    if (json.packages?.[""]) json.packages[""].version = version;
    fs.writeFileSync(p, `${JSON.stringify(json, null, 2)}\n`);
  }
  console.log(`CHANGELOG.md, package.json and package-lock.json now say ${version}. Commit, merge, then tag the merge v${version} and push the tag.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
