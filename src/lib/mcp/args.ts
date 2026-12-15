/**
 * Arguments checked against a tool's own inputSchema before its handler runs.
 * Pure, so tools/rules.test.mjs pins it.
 *
 * Models send arguments close to right, not right: applicationId for
 * application_id, "Interview" for INTERVIEW, the string "true". Without this,
 * a misspelt name reads as missing ("application_id is required") and a wrong
 * enum reaches Prisma, which throws, so the assistant hears "failed on the
 * server" and the owner's error log and alert email count it as a crash. Here
 * the first becomes a sentence naming the argument it meant, and the second is
 * either fixed (a case difference, a boolean or number sent as text) or
 * refused with the values it takes.
 *
 * Only the top level is checked; nested lists (questions, rankings) are the
 * data layer's to validate, with its own messages.
 */

type Json = Record<string, unknown>;
type Prop = { type?: string | string[]; enum?: readonly unknown[] };

export type ArgsCheck = { args: Json; error?: undefined } | { args?: undefined; error: string };

/** camelCase, kebab-case and stray capitals, folded to the snake_case every tool uses. */
function snake(key: string) {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[-\s]+/g, "_")
    .toLowerCase();
}

/** The closest known name, for "did you mean". */
export function closest(given: string, known: readonly string[]): string | undefined {
  const g = snake(given);
  const exact = known.find((k) => k === g);
  if (exact) return exact;
  // id for job_id, application for application_id: a name that is one part of a known one.
  const partial = known.filter((k) => k.split("_").includes(g) || g.split("_").includes(k) || k.startsWith(g) || g.startsWith(k));
  if (partial.length === 1) return partial[0];
  // Nearest by edits, preferring the same verb: get_applicant is get_application, not add_applicant.
  let best: string | undefined;
  let score = Infinity;
  let edits = Infinity;
  for (const k of known) {
    const d = distance(g, k);
    const sc = d + (k.split("_")[0] === g.split("_")[0] ? 0 : 2);
    if (sc < score) [best, score, edits] = [k, sc, d];
  }
  return best && edits <= Math.max(2, Math.floor(best.length / 3)) ? best : undefined;
}

function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

const types = (p: Prop) => (Array.isArray(p.type) ? p.type : p.type ? [p.type] : []);

/**
 * The arguments a handler should see, or the one sentence an assistant needs
 * to fix its call. A name that only differs by case or style (applicationId)
 * is renamed rather than refused, since there is no other reading of it.
 */
export function checkArgs(tool: string, schema: { properties?: Record<string, Prop> }, given: unknown): ArgsCheck {
  const props = schema.properties ?? {};
  const known = Object.keys(props);
  if (given === undefined || given === null) return { args: {} };
  if (typeof given !== "object" || Array.isArray(given)) return { error: `${tool} takes its arguments as an object of names and values.` };
  const out: Json = {};
  const unknown: string[] = [];
  for (const [key, value] of Object.entries(given as Json)) {
    if (key in props) out[key] = value;
    else if (known.includes(snake(key)) && !(snake(key) in (given as Json))) out[snake(key)] = value;
    else unknown.push(key);
  }
  if (unknown.length) {
    const hints = unknown.map((k) => {
      const near = closest(k, known);
      return near ? `${k} (did you mean ${near}?)` : k;
    });
    const takes = known.length ? `It takes: ${known.join(", ")}.` : "It takes no arguments.";
    return { error: `${tool} has no argument ${hints.join(", ")}. ${takes}` };
  }
  for (const [key, value] of Object.entries(out)) {
    const p = props[key];
    if (value === null || value === undefined) continue;
    const t = types(p);
    if (t.includes("boolean") && typeof value === "string" && /^(true|false)$/i.test(value.trim())) out[key] = value.trim().toLowerCase() === "true";
    else if (t.includes("number") && typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) out[key] = Number(value);
    else if (t.includes("boolean") && typeof out[key] !== "boolean" && !t.includes("string")) return { error: `${key} is true or false.` };
    if (p.enum && typeof out[key] === "string") {
      const v = out[key] as string;
      const allowed = p.enum.filter((e): e is string => typeof e === "string");
      if (!allowed.includes(v)) {
        const fold = (x: string) => x.trim().toLowerCase().replace(/[\s-]+/g, "_");
        const match = allowed.find((a) => fold(a) === fold(v));
        if (match) out[key] = match;
        else return { error: `${key} is one of ${allowed.join(", ")}${p.enum.includes(null) ? ", or null" : ""}; "${v}" isn't one of them.` };
      }
    }
  }
  return { args: out };
}
