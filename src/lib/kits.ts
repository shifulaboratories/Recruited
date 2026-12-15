/**
 * Interview kits: for each round of a job's interviews, the questions to ask
 * and what a good answer sounds like. Stored on Job.kits, replaced whole, and
 * shown beside the scorecard (the app, the interviewer's link, get_application)
 * so every interviewer asks the same things and rates against the same bar.
 *
 * A contract like the question format: every field but the question has a
 * default, so a half-written kit still shows.
 *
 * Pure module (zod only) so tools/rules.test.mjs can load it.
 */
import { z } from "zod";

export const KitQuestionSchema = z
  .object({
    question: z.string().trim().min(1).max(500),
    /** What a strong answer has in it, in the person's words. */
    listenFor: z.string().trim().max(1000).default(""),
  })
  .strict();

export const KitSchema = z
  .object({
    /** The round it's for: 1 is the first conversation. */
    round: z.number().int().min(1).max(20),
    /** What the round is: "screening call", "work sample review". */
    title: z.string().trim().max(120).default(""),
    questions: z.array(KitQuestionSchema).max(20).default([]),
  })
  .strict();

export type InterviewKit = z.infer<typeof KitSchema>;

export const KitsSchema = z
  .array(KitSchema)
  .max(10)
  .superRefine((kits, ctx) => {
    const seen = new Set<number>();
    kits.forEach((k, i) => {
      if (seen.has(k.round)) ctx.addIssue({ code: "custom", path: [i, "round"], message: `two kits for round ${k.round}` });
      seen.add(k.round);
    });
  });

/** Read stored kits leniently: anything malformed is dropped. */
export function readKits(json: unknown): InterviewKit[] {
  if (!Array.isArray(json)) return [];
  const out: InterviewKit[] = [];
  for (const k of json) {
    const p = KitSchema.safeParse(k);
    if (p.success) out.push(p.data);
  }
  return out.sort((a, b) => a.round - b.round);
}

/** The kit for one interview round, or null. */
export function kitFor(kits: InterviewKit[], round: number): InterviewKit | null {
  return kits.find((k) => k.round === round) ?? null;
}

/**
 * Kits from the plain form the app's editor uses: one block per round, a
 * first line naming it ("Round 1: Screening call"), then one question per
 * line, with what to listen for after " | ".
 */
export function parseKitText(text: string): InterviewKit[] {
  const kits: InterviewKit[] = [];
  let current: InterviewKit | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^[-*]\s+/, "");
    if (!line) continue;
    const head = /^(?:#+\s*)?round\s+(\d+)\s*[:.-]?\s*(.*)$/i.exec(line);
    if (head) {
      current = { round: Number(head[1]), title: head[2].trim(), questions: [] };
      kits.push(current);
      continue;
    }
    if (!current) {
      current = { round: kits.length + 1, title: "", questions: [] };
      kits.push(current);
    }
    const [question, ...rest] = line.split(" | ");
    current.questions.push({ question: question.trim(), listenFor: rest.join(" | ").trim() });
  }
  return kits;
}

/** The same kits back in that plain form, for the editor. */
export function kitText(kits: InterviewKit[]): string {
  return kits
    .map((k) => [`Round ${k.round}${k.title ? `: ${k.title}` : ""}`, ...k.questions.map((q) => `- ${q.question}${q.listenFor ? ` | ${q.listenFor}` : ""}`)].join("\n"))
    .join("\n\n");
}
