/**
 * The tool definitions themselves, read the way a client reads tools/list.
 * No database: tools.ts is loaded through jiti and nothing is called.
 *
 *   node --test tools/tools.test.mjs      (part of npm run check)
 *
 * The description is the interface, so these pin what makes one usable: every
 * argument described, every required id saying where it comes from, every
 * tool named in a description or a prompt existing, dry runs defaulting to
 * true, and the annotations a client uses to decide what to confirm agreeing
 * with what the tool does. tools/probe.mjs runs each tool against real rows.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const jiti = createJiti(import.meta.url, { alias: { "@": path.join(root, "src") }, interopDefault: true });
const { TOOLS, PROMPTS } = await jiti.import(path.join(root, "src/lib/mcp/tools.ts"));
const { SCREEN_OF } = await jiti.import(path.join(root, "src/lib/mcp/screens.ts"));
const { SCOPED_TOOLS, OWNER_TOOLS } = await jiti.import(path.join(root, "src/lib/team.ts"));

const names = new Set(TOOLS.map((t) => t.name));
const argNames = new Set(TOOLS.flatMap((t) => Object.keys(t.inputSchema.properties ?? {})));
const each = (fn) => {
  const bad = [];
  for (const t of TOOLS) for (const problem of fn(t) ?? []) bad.push(`${t.name}: ${problem}`);
  assert.deepEqual(bad, []);
};

test("names are unique snake_case under 64 characters, with a title", () => {
  assert.equal(names.size, TOOLS.length);
  each((t) => [!/^[a-z][a-z0-9_]{1,63}$/.test(t.name) && "name isn't snake_case under 64", !t.title?.trim() && "no title"].filter(Boolean));
});

test("descriptions say enough, in the house voice", () => {
  each((t) =>
    [
      t.description.length < 80 && "description under 80 characters",
      /!/.test(t.description) && "exclamation mark",
      /\p{Extended_Pictographic}/u.test(t.description) && "emoji",
      /\s{2,}/.test(t.description) && "double space (a missing word between joined strings?)",
      !/[.)]$/.test(t.description.trim()) && "doesn't end a sentence",
    ].filter(Boolean),
  );
});

test("every argument is described, and every required one exists", () => {
  each((t) => {
    const s = t.inputSchema;
    const props = s.properties ?? {};
    return [
      s.type !== "object" && "inputSchema isn't an object",
      s.additionalProperties !== false && "inputSchema allows arguments it doesn't list",
      ...(s.required ?? []).filter((r) => !(r in props)).map((r) => `requires ${r}, which isn't a property`),
      ...Object.entries(props)
        .filter(([, p]) => !p.description?.trim())
        .map(([k]) => `${k} has no description`),
    ].filter(Boolean);
  });
});

test("a required id says which tool it comes from", () => {
  each((t) =>
    (t.inputSchema.required ?? [])
      .filter((k) => k.endsWith("_id"))
      .filter((k) => {
        const d = t.inputSchema.properties[k].description ?? "";
        return !/\bfrom\b|names likely/.test(d) || ![...d.matchAll(/\b[a-z]+_[a-z_]+\b/g)].some(([w]) => names.has(w));
      })
      .map((k) => `${k} doesn't say where its id comes from`),
  );
});

/** snake_case words in prose that are neither a tool nor an argument: likely a renamed or removed tool. */
const PROSE = new Set(["first_name", "status_link", "screening_link", "at_company", "image_or_pdf", "short_text", "long_text", "yes_no", "single_choice", "multi_choice", "in_person", "write_variant", "onlinejobs_ph", "lowercase_with_underscores", "last_name", "a_tier", "ops_va"]);
const strayWords = (text) => [...text.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map(([w]) => w).filter((w) => !names.has(w) && !argNames.has(w) && !PROSE.has(w));

test("every snake_case name in a description is a tool or an argument", () => {
  each((t) => {
    const props = Object.values(t.inputSchema.properties ?? {}).map((p) => p.description ?? "");
    return [...new Set(strayWords([t.description, ...props].join(" ")))].map((w) => `mentions ${w}, which is no tool or argument`);
  });
});

test("every tool a prompt names exists, and prompts render with their arguments", () => {
  const bad = [];
  for (const p of PROMPTS) {
    const text = p.render(Object.fromEntries(p.arguments.map((a) => [a.name, `<${a.name}>`])));
    for (const w of new Set(strayWords(text))) bad.push(`${p.name} mentions ${w}`);
    if (!p.description.trim() || !p.title.trim()) bad.push(`${p.name} has no title or description`);
  }
  assert.deepEqual(bad, []);
});

test("a dry run defaults to true, and says so", () => {
  each((t) => {
    const d = t.inputSchema.properties?.dry_run;
    return d && !/\(default\)|defaults? to true|\(the default/i.test(`${d.description} ${t.description}`) ? ["dry_run doesn't say it defaults to true"] : [];
  });
});

test("annotations agree with what the tool does", () => {
  each((t) => {
    const a = t.annotations;
    const props = t.inputSchema.properties ?? {};
    return [
      a.readOnlyHint && a.destructiveHint && "read-only and destructive",
      a.readOnlyHint && /^(create|update|set|delete|save|send|add|record|import|merge|move|archive|invite|load|wipe)_/.test(t.name) && "named for a change but marked read-only",
      !a.readOnlyHint && /^(list|get)_/.test(t.name) && !["get_screening_link", "get_scorecard_link", "get_password_reset_link"].includes(t.name) && "named for a read but not marked read-only",
      "delete" in props && !a.destructiveHint && "can delete for good but isn't marked destructive",
      /\bPERMANENT\b|for good|can't be undone|no undo/i.test(t.description) && !a.destructiveHint && !a.readOnlyHint && "says it's permanent but isn't marked destructive",
      /^send_/.test(t.name) && !a.openWorldHint && "sends outside but isn't open-world",
    ].filter(Boolean);
  });
});

test("role lists and screen links name real tools", () => {
  for (const n of [...Object.values(SCOPED_TOOLS).flat(), ...OWNER_TOOLS, ...Object.keys(SCREEN_OF)]) assert.ok(names.has(n), `${n} is no tool`);
});
