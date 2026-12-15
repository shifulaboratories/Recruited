/**
 * The question format shared by the database (Form.questions), the public form
 * pages and the MCP tools. A contract in the same way Hired's resume schema is:
 * every field but id, label and type has a default, so a half-written form
 * still renders, and changing what a field means breaks old forms.
 *
 * Pure module (zod only) so tools/rules.test.mjs can load it.
 */
import { z } from "zod";

// The question types live in question-types.ts, without zod, for the public form's bundle.
// Relative, with its extension, for the same reason as boards.ts: rules.test.mjs loads this in plain Node.
import { FILE_TYPES, QUESTION_TYPES, WRITTEN_TYPES, type QuestionType } from "./question-types.ts";
export { FILE_TYPES, QUESTION_TYPES, WRITTEN_TYPES, type QuestionType };

export const KnockoutSchema = z
  .object({
    /** For yes_no and single_choice: the answer(s) that pass. */
    accept: z.array(z.string()).optional(),
    /** For number: the smallest and largest value that pass. */
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .strict();

/**
 * Points for one answer, toward a starting rank: { answer, points } for
 * yes_no and the choice types, { min, max, points } for number (either end
 * may be left open). The rubric's numbers, never a decision: rank_applicants
 * and the person still decide the tier.
 */
export const PointsRuleSchema = z
  .object({
    answer: z.string().max(200).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    points: z.number().int().min(-100).max(100),
  })
  .strict();
export type PointsRule = z.infer<typeof PointsRuleSchema>;
const SCORED_TYPES: readonly QuestionType[] = ["yes_no", "single_choice", "multi_choice", "number"];

export const QuestionSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .max(60)
      .regex(/^[a-z0-9_]+$/, "ids are lowercase letters, digits and underscores"),
    label: z.string().min(1).max(500),
    type: z.enum(QUESTION_TYPES),
    required: z.boolean().default(false),
    help: z.string().max(500).default(""),
    options: z.array(z.string().min(1).max(200)).max(30).default([]),
    /** A screening rule. An answer outside it marks the application as not meeting a must-have. */
    knockout: KnockoutSchema.optional(),
    /** For long_text: a soft limit shown to the applicant. */
    maxWords: z.number().int().positive().optional(),
    /** For file: what may be attached. One file per question, up to 10 MB. */
    accept: z.enum(["image", "pdf", "image_or_pdf"]).default("image_or_pdf"),
    /** For task: the work to do, in markdown. Shown above the answer box. */
    brief: z.string().max(6000).default(""),
    /** For task: roughly how long it should take, in minutes. Shown to the applicant. */
    minutes: z.number().int().positive().max(480).optional(),
    /** For video: the longest recording, in seconds. */
    maxSeconds: z.number().int().min(15).max(300).default(90),
    /** For yes_no, the choice types and number: points per answer, for a starting rank. */
    points: z.array(PointsRuleSchema).max(30).optional(),
  })
  .strict();

export type FormQuestion = z.infer<typeof QuestionSchema>;

export const QuestionsSchema = z
  .array(QuestionSchema)
  .max(40)
  .superRefine((qs, ctx) => {
    const seen = new Set<string>();
    qs.forEach((q, i) => {
      if (seen.has(q.id)) ctx.addIssue({ code: "custom", path: [i, "id"], message: `duplicate id "${q.id}"` });
      seen.add(q.id);
      if (["name", "email"].includes(q.id))
        ctx.addIssue({ code: "custom", path: [i, "id"], message: `"${q.id}" is asked on every form already; drop it` });
      if ((q.type === "single_choice" || q.type === "multi_choice") && q.options.length < 2)
        ctx.addIssue({ code: "custom", path: [i, "options"], message: "a choice question needs at least two options" });
      if (q.knockout?.accept && q.type === "single_choice") {
        const bad = q.knockout.accept.filter((a) => !q.options.includes(a));
        if (bad.length) ctx.addIssue({ code: "custom", path: [i, "knockout"], message: `knockout accepts ${bad.join(", ")}, which is not an option` });
      }
      if (q.points?.length) {
        if (!SCORED_TYPES.includes(q.type)) ctx.addIssue({ code: "custom", path: [i, "points"], message: `points work on yes_no, choice and number questions, not ${q.type}` });
        const options = q.type === "yes_no" ? ["Yes", "No"] : q.options;
        for (const r of q.points) {
          if (q.type === "number" ? r.answer !== undefined || (r.min === undefined && r.max === undefined) : r.answer === undefined)
            ctx.addIssue({ code: "custom", path: [i, "points"], message: q.type === "number" ? "number points are { min, max, points }" : "choice points are { answer, points }" });
          else if (r.answer !== undefined && !options.includes(r.answer))
            ctx.addIssue({ code: "custom", path: [i, "points"], message: `points for "${r.answer}", which is not an option` });
        }
      }
    });
  });

/** Read stored JSON leniently: anything malformed is dropped rather than breaking the page. */
export function readQuestions(json: unknown): FormQuestion[] {
  if (!Array.isArray(json)) return [];
  const out: FormQuestion[] = [];
  for (const q of json) {
    const parsed = QuestionSchema.safeParse(q);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

export type KnockoutResult = { questionId: string; label: string; answer: string; expected: string };

/** Which must-haves an answer set misses. Empty means every knockout passed. */
export function failedKnockouts(questions: FormQuestion[], answers: Record<string, string>): KnockoutResult[] {
  const failed: KnockoutResult[] = [];
  for (const q of questions) {
    const k = q.knockout;
    if (!k) continue;
    const a = (answers[q.id] ?? "").trim();
    if (k.accept) {
      const given = q.type === "multi_choice" ? a.split("\n").filter(Boolean) : [a];
      if (!given.some((g) => k.accept!.includes(g)))
        failed.push({ questionId: q.id, label: q.label, answer: a, expected: k.accept.join(" or ") });
    }
    if (k.min !== undefined || k.max !== undefined) {
      const n = Number(a.replace(/[, ]/g, ""));
      const ok = a !== "" && Number.isFinite(n) && (k.min === undefined || n >= k.min) && (k.max === undefined || n <= k.max);
      if (!ok)
        failed.push({
          questionId: q.id,
          label: q.label,
          answer: a,
          expected: k.min !== undefined && k.max !== undefined ? `${k.min} to ${k.max}` : k.min !== undefined ? `at least ${k.min}` : `at most ${k.max}`,
        });
    }
  }
  return failed;
}

/**
 * An answer as it should be kept. A link typed without its scheme, like
 * linkedin.com/in/jane, gets https:// in front: people type links that way,
 * and turning one away for it costs an applicant for nothing. Anything that
 * doesn't look like a web address is left alone for validateAnswer to judge.
 */
export function normalizeAnswer(q: FormQuestion, value: string): string {
  const v = value.trim();
  if (q.type === "url" && v && !/^[a-z][a-z0-9+.-]*:/i.test(v) && /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(v)) return `https://${v}`;
  return value;
}

/** Check one answer against its question's type. Returns an error to show, or null. */
export function validateAnswer(q: FormQuestion, value: string): string | null {
  const v = value.trim();
  if (!v) return q.required ? "This one is required." : null;
  switch (q.type) {
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : "That doesn't look like an email address.";
    case "url":
      return /^https?:\/\/\S+$/i.test(v) ? null : "Paste a full link starting with http.";
    case "number":
      return Number.isFinite(Number(v.replace(/[, ]/g, ""))) ? null : "Enter a number.";
    case "yes_no":
      return v === "Yes" || v === "No" ? null : "Choose yes or no.";
    case "single_choice":
      return q.options.includes(v) ? null : "Choose one of the options.";
    case "file":
    case "video":
      return null;
    case "multi_choice":
      return v.split("\n").every((x) => q.options.includes(x)) ? null : "Choose from the options.";
    default:
      return v.length > 20000 ? "That's longer than this form accepts." : null;
  }
}

/** The points one answer earns and the most its question can give. Null when the question doesn't score. */
export function answerPoints(q: FormQuestion, value: string): { points: number; max: number } | null {
  const rules = q.points ?? [];
  if (!rules.length) return null;
  const v = value.trim();
  if (q.type === "number") {
    const max = Math.max(0, ...rules.map((r) => r.points));
    const n = Number(v.replace(/[, ]/g, ""));
    if (!v || !Number.isFinite(n)) return { points: 0, max };
    // Ranges may overlap ("2 or more: 2", "5 or more: 3"); the best one that fits counts, whatever the order.
    const hits = rules.filter((r) => (r.min === undefined || n >= r.min) && (r.max === undefined || n <= r.max));
    return { points: hits.length ? Math.max(...hits.map((r) => r.points)) : 0, max };
  }
  const by = new Map(rules.map((r) => [r.answer!, r.points]));
  if (q.type === "multi_choice") {
    const max = rules.reduce((sum, r) => sum + Math.max(0, r.points), 0);
    return { points: v.split("\n").filter(Boolean).reduce((sum, x) => sum + (by.get(x) ?? 0), 0), max };
  }
  return { points: by.get(v) ?? 0, max: Math.max(0, ...rules.map((r) => r.points)) };
}

/** Points across a form's answers, or null when no question scores. */
export function formPoints(questions: FormQuestion[], answers: Record<string, string>): { points: number; max: number } | null {
  let points = 0;
  let max = 0;
  let any = false;
  for (const q of questions) {
    const p = answerPoints(q, answers[q.id] ?? "");
    if (!p) continue;
    any = true;
    points += p.points;
    max += p.max;
  }
  return any ? { points, max } : null;
}
