/**
 * The kinds of question a form can ask. Pure and dependency-free, so the
 * public form can import them without zod; forms.ts re-exports them.
 */

export const QUESTION_TYPES = [
  "short_text",
  "long_text",
  "email",
  "phone",
  "url",
  "number",
  "yes_no",
  "single_choice",
  "multi_choice",
  "file",
  /** A work sample: a brief to read and a written deliverable. Tracked like long_text. */
  "task",
  /** A short answer on camera, recorded in the browser (or uploaded) and kept like a file. */
  "video",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

/** The types whose answers are typed by a person, and so get provenance tracking. */
export const WRITTEN_TYPES: QuestionType[] = ["short_text", "long_text", "task"];

/** The types whose answer is an attachment rather than text. */
export const FILE_TYPES: QuestionType[] = ["file", "video"];

