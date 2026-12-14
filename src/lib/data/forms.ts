import type { FormKind } from "@prisma/client";
import { db } from "@/lib/db";
import { notFound, UserError } from "@/lib/data/errors";
import { requireJob } from "@/lib/data/jobs";
import { formPoints, QuestionsSchema, readQuestions, type FormQuestion } from "@/lib/forms";
import { slug } from "@/lib/ids";

/**
 * Forms: the application form a job's apply page shows, and screening forms
 * sent to an applicant afterwards. Questions are replaced whole on save, which
 * is safe because every answer stores the label it was asked under.
 */

function parse(questions: unknown): FormQuestion[] {
  const r = QuestionsSchema.safeParse(questions);
  if (!r.success) {
    const msg = r.error.issues.map((i) => `${i.path.join(".") || "questions"}: ${i.message}`).join("; ");
    throw new UserError(`The questions don't fit the form format: ${msg}`);
  }
  return r.data;
}

/**
 * The job's application form, created on first save and replaced after that.
 * A job has at most one.
 */
export async function setApplicationForm(userId: string, jobId: string, questions: unknown, name = "") {
  const job = await requireJob(userId, jobId);
  const qs = parse(questions);
  const existing = await db.form.findFirst({ where: { userId, jobId: job.id, kind: "APPLICATION" } });
  if (existing) {
    const f = await db.form.update({ where: { id: existing.id }, data: { questions: qs, ...(name ? { name } : {}) } });
    await rescore(userId, f.id, qs);
    return f;
  }
  return db.form.create({ data: { userId, jobId: job.id, kind: "APPLICATION", name: name || "Application", questions: qs, slug: slug() } });
}

export async function createScreeningForm(userId: string, jobId: string, name: string, questions: unknown) {
  const job = await requireJob(userId, jobId);
  const qs = parse(questions);
  if (!qs.length) throw new UserError("A screening form needs at least one question.");
  return db.form.create({ data: { userId, jobId: job.id, kind: "SCREENING", name: name || "Screening", questions: qs, slug: slug() } });
}

export async function requireForm(userId: string, formId: string) {
  const f = await db.form.findFirst({ where: { id: formId, userId, job: { archivedAt: null } } });
  if (!f) notFound("form");
  return f;
}

/** Replace a form's questions (and optionally its name). Read it first: what you send is all it will ask. */
export async function replaceFormQuestions(userId: string, formId: string, questions: unknown, name?: string) {
  const f = await requireForm(userId, formId);
  const qs = parse(questions);
  if (f.kind === "SCREENING" && !qs.length) throw new UserError("A screening form needs at least one question.");
  const updated = await db.form.update({ where: { id: f.id }, data: { questions: qs, ...(name ? { name } : {}) } });
  await rescore(userId, f.id, qs);
  return updated;
}

export async function getForm(userId: string, formId: string) {
  const f = await requireForm(userId, formId);
  return { ...f, questions: readQuestions(f.questions) };
}

export async function listForms(userId: string, jobId: string, kind?: FormKind) {
  const job = await requireJob(userId, jobId);
  const forms = await db.form.findMany({ where: { userId, jobId: job.id, ...(kind ? { kind } : {}) }, orderBy: { createdAt: "asc" } });
  return forms.map((f) => ({ ...f, questions: readQuestions(f.questions) }));
}

/**
 * Every question this workspace has asked, on any job's application or
 * screening form, once each: the same wording and type count as one question.
 * Newest wording first among ties; each says how many forms used it and on
 * which jobs, so a new form can start from what worked. Reads only; the
 * questions come back whole (knockout rules, options, briefs included) so
 * they can be copied into another form as they are.
 */
export async function questionBank(userId: string, opts: { search?: string; excludeJobId?: string; limit?: number } = {}) {
  const forms = await db.form.findMany({
    where: { userId, job: { sample: false, archivedAt: null }, ...(opts.excludeJobId ? { jobId: { not: opts.excludeJobId } } : {}) },
    orderBy: { updatedAt: "desc" },
    select: { kind: true, questions: true, job: { select: { title: true } } },
  });
  const key = (q: FormQuestion) => `${q.type}|${q.label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()}`;
  const bank = new Map<string, { question: FormQuestion; forms: number; jobs: Set<string>; kinds: Set<string> }>();
  for (const f of forms)
    for (const q of readQuestions(f.questions)) {
      const k = key(q);
      const row = bank.get(k) ?? { question: q, forms: 0, jobs: new Set<string>(), kinds: new Set<string>() };
      row.forms++;
      row.jobs.add(f.job.title);
      row.kinds.add(f.kind);
      bank.set(k, row);
    }
  const words = (opts.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const rows = [...bank.values()]
    .filter((r) => words.every((w) => `${r.question.label} ${r.question.help} ${r.question.brief ?? ""}`.toLowerCase().includes(w)))
    .sort((a, b) => b.forms - a.forms);
  const limit = Math.min(Math.max(1, opts.limit ?? 50), 200);
  return {
    total: rows.length,
    questions: rows.slice(0, limit).map((r) => ({
      question: r.question,
      usedOn: r.forms,
      jobs: [...r.jobs].slice(0, 5),
      on: [...r.kinds].map((k) => (k === "APPLICATION" ? "application" : "screening")),
    })),
  };
}

/**
 * Work out every submission's points again after a form's questions change,
 * so a change to the points per answer reaches people who already applied.
 * Only rows whose number changed are written.
 */
async function rescore(userId: string, formId: string, questions: FormQuestion[]) {
  const subs = await db.submission.findMany({
    where: { userId, formId },
    select: { id: true, points: true, pointsMax: true, answers: { select: { questionId: true, value: true } } },
    take: 5000,
  });
  for (const sub of subs) {
    const p = formPoints(questions, Object.fromEntries(sub.answers.map((a) => [a.questionId, a.value])));
    const next = { points: p?.points ?? null, pointsMax: p?.max ?? null };
    if (next.points !== sub.points || next.pointsMax !== sub.pointsMax) await db.submission.update({ where: { id: sub.id }, data: next });
  }
}
