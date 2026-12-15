import type { JobStatus, Prisma, Stage } from "@prisma/client";
import { db } from "@/lib/db";
import { notFound, UserError } from "@/lib/data/errors";
import { checkSteps, effectiveSteps, readSteps, stepOf } from "@/lib/steps";
import { slug } from "@/lib/ids";
import { KitsSchema, readKits } from "@/lib/kits";
import { payTransparencyWarning } from "@/lib/pay";
import { gate, SYSTEM_ACTOR, type Actor } from "@/lib/data/approvals";

/**
 * Jobs: the roles a workspace is hiring for. userId is the first positional
 * argument of every function here and every query filters on it.
 *
 * Jobs carry archivedAt. Every read below excludes archived rows; if you add a
 * read, filter it too.
 */

export const WORKPLACES = ["remote", "hybrid", "onsite"] as const;
export const EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "internship", "temporary"] as const;
export const SALARY_PERIODS = ["hour", "month", "year"] as const;
export const JOB_STATUSES: JobStatus[] = ["DRAFT", "OPEN", "CLOSED"];

export type JobInput = {
  title?: string;
  team?: string;
  location?: string;
  workplace?: string;
  employmentType?: string;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string;
  salaryPeriod?: string;
  description?: string;
  rubric?: string;
  afterApply?: string;
  status?: JobStatus;
  /** Always hiring: a hire doesn't fill it. */
  evergreen?: boolean;
  /** Offer the voluntary demographics survey after applying (US roles). */
  demographicsSurvey?: boolean;
  /** Interview kits per round (src/lib/kits.ts). Replaces the job's kits whole. */
  kits?: unknown;
  /** The hiring-plan line this job fills. null unlinks it. */
  planLineId?: string | null;
};

function cleanKits(kits: unknown) {
  const r = KitsSchema.safeParse(kits);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new UserError(`interview_kits: ${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}. Each kit is { round, title, questions: [{ question, listen_for }] }.`);
  }
  return r.data;
}

async function checkPlanLine(userId: string, planLineId: string | null | undefined) {
  if (!planLineId) return;
  const line = await db.planLine.findFirst({ where: { id: planLineId, userId }, select: { status: true } });
  if (!line) notFound("hiring-plan line");
  if (line.status === "DROPPED") throw new UserError("That hiring-plan line was dropped. Put it back in the plan first.");
}

/**
 * Opening a job may wait for the owner (approvals.ts). When it does, the job
 * keeps its other changes and its old status, and pendingApproval says so.
 */
async function openOrAsk(userId: string, jobId: string, actor: Actor) {
  const waiting = await gate(userId, actor, { kind: "JOB", jobId });
  if (waiting) return waiting;
  await db.job.update({ where: { id: jobId }, data: { status: "OPEN", closedAt: null } });
  return null;
}

function check(input: JobInput) {
  if (input.workplace && !(WORKPLACES as readonly string[]).includes(input.workplace))
    throw new UserError(`workplace is one of ${WORKPLACES.join(", ")}.`);
  if (input.employmentType && !(EMPLOYMENT_TYPES as readonly string[]).includes(input.employmentType))
    throw new UserError(`employmentType is one of ${EMPLOYMENT_TYPES.join(", ")}.`);
  if (input.salaryPeriod && !(SALARY_PERIODS as readonly string[]).includes(input.salaryPeriod))
    throw new UserError(`salaryPeriod is one of ${SALARY_PERIODS.join(", ")}.`);
  for (const pay of [input.salaryMin, input.salaryMax])
    if (pay != null && (!Number.isFinite(pay) || pay < 0)) throw new UserError("Pay is a number of 0 or more. Leave it out if it isn't decided yet.");
  if (input.salaryMin != null && input.salaryMax != null && input.salaryMin > input.salaryMax)
    throw new UserError("The bottom of the pay range is above the top. Swap them, or give one number.");
  if (input.salaryCurrency !== undefined && !/^[A-Za-z]{3}$/.test(input.salaryCurrency.trim()))
    throw new UserError("The currency is a three-letter code, like USD, EUR or PHP.");
  if (input.title !== undefined && !input.title.trim()) throw new UserError("A job needs a title.");
  if (input.afterApply && input.afterApply.split("\n").filter((l) => l.trim()).length > 6) throw new UserError("Keep what happens next to six steps or fewer, one per line.");
}

export async function createJob(userId: string, input: JobInput & { title: string }, actor: Actor = SYSTEM_ACTOR) {
  check(input);
  const kits = input.kits === undefined ? [] : cleanKits(input.kits);
  await checkPlanLine(userId, input.planLineId);
  const created = await db.job.create({
    data: {
      userId,
      title: input.title.trim(),
      team: input.team ?? "",
      location: input.location ?? "",
      workplace: input.workplace ?? "remote",
      employmentType: input.employmentType ?? "full_time",
      salaryMin: input.salaryMin ?? null,
      salaryMax: input.salaryMax ?? null,
      salaryCurrency: (input.salaryCurrency ?? "USD").trim().toUpperCase(),
      salaryPeriod: input.salaryPeriod ?? "year",
      description: input.description ?? "",
      rubric: input.rubric ?? "",
      afterApply: input.afterApply ?? "",
      // OPEN goes through openOrAsk below, which may wait for the owner.
      status: input.status === "OPEN" ? "DRAFT" : (input.status ?? "DRAFT"),
      evergreen: input.evergreen ?? false,
      demographicsSurvey: input.demographicsSurvey ?? false,
      closedAt: input.status === "CLOSED" ? new Date() : null,
      kits,
      planLineId: input.planLineId ?? null,
    },
  });
  const pendingApproval = input.status === "OPEN" ? await openOrAsk(userId, created.id, actor) : null;
  const job = pendingApproval || input.status !== "OPEN" ? created : { ...created, status: "OPEN" as JobStatus };
  return { ...job, pendingApproval };
}

/** Changes only the fields given. */
export async function updateJob(userId: string, jobId: string, input: JobInput, actor: Actor = SYSTEM_ACTOR) {
  check(input);
  const job = await requireJob(userId, jobId);
  await checkPlanLine(userId, input.planLineId);
  const { kits, planLineId, ...plain } = input;
  const opening = input.status === "OPEN" && job.status !== "OPEN";
  if (opening) delete plain.status;
  const data: Prisma.JobUncheckedUpdateInput = {};
  for (const [k, v] of Object.entries(plain)) if (v !== undefined) (data as Record<string, unknown>)[k] = v;
  if (kits !== undefined) data.kits = cleanKits(kits);
  if (planLineId !== undefined) data.planLineId = planLineId;
  // The retention clock (privacy.ts) starts when a job closes, and stops if it reopens.
  if (input.status === "CLOSED" && job.status !== "CLOSED") data.closedAt = new Date();
  if (input.status && input.status !== "CLOSED") data.closedAt = null;
  if (typeof data.salaryCurrency === "string") data.salaryCurrency = data.salaryCurrency.trim().toUpperCase();
  const updated = await db.job.update({ where: { id: jobId }, data });
  const pendingApproval = opening ? await openOrAsk(userId, jobId, actor) : null;
  return { ...updated, status: opening && !pendingApproval ? ("OPEN" as JobStatus) : updated.status, pendingApproval };
}

/**
 * A new role from an existing one: its fields, rubric, stages, forms and
 * listings, so a second opening of the same role doesn't start from scratch.
 * The copy is a DRAFT; its listings are drafts with their own apply links, no
 * board address and no spend; nobody who applied comes with it. What you pass
 * wins over the original's.
 */
export async function duplicateJob(userId: string, jobId: string, input: JobInput = {}) {
  check(input);
  const from = await db.job.findFirst({
    where: { id: jobId, userId, archivedAt: null },
    include: { forms: { orderBy: { createdAt: "asc" } }, listings: { orderBy: [{ board: "asc" }, { variant: "asc" }] } },
  });
  if (!from) notFound("job");
  const title = input.title?.trim() || `${from.title} (copy)`;
  return db.$transaction(async (tx) => {
    const job = await tx.job.create({
      data: {
        userId,
        title,
        team: input.team ?? from.team,
        location: input.location ?? from.location,
        workplace: input.workplace ?? from.workplace,
        employmentType: input.employmentType ?? from.employmentType,
        salaryMin: input.salaryMin !== undefined ? input.salaryMin : from.salaryMin,
        salaryMax: input.salaryMax !== undefined ? input.salaryMax : from.salaryMax,
        salaryCurrency: (input.salaryCurrency ?? from.salaryCurrency).trim().toUpperCase(),
        salaryPeriod: input.salaryPeriod ?? from.salaryPeriod,
        description: input.description ?? from.description,
        rubric: input.rubric ?? from.rubric,
        afterApply: input.afterApply ?? from.afterApply,
        steps: from.steps ?? [],
        kits: from.kits ?? [],
        evergreen: input.evergreen ?? from.evergreen,
        demographicsSurvey: input.demographicsSurvey ?? from.demographicsSurvey,
        status: "DRAFT",
      },
    });
    for (const f of from.forms)
      await tx.form.create({ data: { userId, jobId: job.id, kind: f.kind, name: f.name, questions: f.questions ?? [], slug: slug() } });
    for (const l of from.listings)
      await tx.listing.create({ data: { userId, jobId: job.id, board: l.board, variant: l.variant, title: l.title === from.title ? title : l.title, body: l.body, slug: slug(), status: "DRAFT" } });
    return { job, forms: from.forms.length, listings: from.listings.length, from: { id: from.id, title: from.title } };
  });
}

export async function requireJob(userId: string, jobId: string) {
  const job = await db.job.findFirst({ where: { id: jobId, userId, archivedAt: null } });
  if (!job) notFound("job");
  return job;
}

export async function archiveJob(userId: string, jobId: string) {
  const job = await requireJob(userId, jobId);
  return db.job.update({ where: { id: jobId }, data: { archivedAt: new Date(), status: "CLOSED", closedAt: job.closedAt ?? new Date() } });
}

const STAGES: Stage[] = ["NEW", "SCREEN", "INTERVIEW", "OFFER", "HIRED", "REJECTED"];

function stageCounts(rows: { stage: Stage }[]) {
  const counts = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
  for (const r of rows) counts[r.stage]++;
  return counts;
}

/** jobIds narrows to those jobs: a hiring manager's. */
export async function listJobs(userId: string, opts: { status?: JobStatus; jobIds?: string[] } = {}) {
  const jobs = await db.job.findMany({
    where: { userId, archivedAt: null, ...(opts.status ? { status: opts.status } : {}), ...(opts.jobIds ? { id: { in: opts.jobIds } } : {}) },
    orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
    include: {
      listings: { select: { id: true, board: true, variant: true, status: true } },
      applications: { where: { archivedAt: null }, select: { stage: true } },
    },
  });
  return jobs.map(({ applications, ...j }) => ({ ...j, applicants: applications.length, stages: stageCounts(applications) }));
}

export async function getJob(userId: string, jobId: string) {
  const job = await db.job.findFirst({
    where: { id: jobId, userId, archivedAt: null },
    include: {
      listings: { orderBy: [{ board: "asc" }, { variant: "asc" }] },
      forms: { orderBy: { createdAt: "asc" } },
      applications: { where: { archivedAt: null }, select: { stage: true, step: true } },
    },
  });
  if (!job) notFound("job");
  const { applications, steps: saved, kits, ...rest } = job;
  const steps = effectiveSteps(readSteps(saved));
  const onStep = (id: string) => applications.filter((a) => stepOf(a, steps).id === id).length;
  return {
    ...rest,
    applicants: applications.length,
    stages: stageCounts(applications),
    customSteps: readSteps(saved).length > 0,
    steps: steps.map((s) => ({ ...s, applicants: onStep(s.id) })),
    kits: readKits(kits),
    /** Where the listings likely have to show a pay range and the job has none. Null when fine. */
    payWarning: payTransparencyWarning(job),
  };
}

/**
 * Replace a job's own stages. An empty list goes back to the six usual ones.
 * Applicants keep their stage; one on a step that's gone shows on the first
 * step of their stage.
 */
export async function setJobSteps(userId: string, jobId: string, input: { id?: string; label: string; stage: string }[]) {
  await requireJob(userId, jobId);
  const r = checkSteps(input);
  if ("error" in r) throw new UserError(r.error);
  await db.job.update({ where: { id: jobId }, data: { steps: r.steps } });
  return effectiveSteps(r.steps);
}

export function formatPay(j: { salaryMin: number | null; salaryMax: number | null; salaryCurrency: string; salaryPeriod: string }) {
  if (j.salaryMin == null && j.salaryMax == null) return "";
  const n = (v: number) => v.toLocaleString("en-US");
  const range = j.salaryMin != null && j.salaryMax != null ? `${n(j.salaryMin)}–${n(j.salaryMax)}` : n((j.salaryMin ?? j.salaryMax)!);
  return `${j.salaryCurrency} ${range} per ${j.salaryPeriod}`;
}

/** The two numbers the app's navigation shows, as counts rather than every job and applicant loaded. */
export async function navCounts(userId: string, opts: { jobIds?: string[] } = {}) {
  const scope = opts.jobIds ? { id: { in: opts.jobIds } } : {};
  const [open, applicants] = await Promise.all([
    db.job.count({ where: { userId, archivedAt: null, status: "OPEN", ...scope } }),
    db.application.count({ where: { userId, archivedAt: null, job: { userId, archivedAt: null, ...scope } } }),
  ]);
  return { open, applicants };
}

/**
 * How many applied to each job on each of the last `days` days (UTC), oldest
 * first: the sparkline on a job's card on Jobs. Archived jobs and applications
 * don't count. jobIds narrows to a hiring manager's jobs.
 */
export async function arrivalsByDay(userId: string, opts: { jobIds?: string[]; days?: number; now?: Date } = {}) {
  const days = Math.min(Math.max(opts.days ?? 14, 1), 90);
  const now = opts.now ?? new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const since = new Date(today - (days - 1) * 86_400_000);
  const rows = await db.application.findMany({
    where: { userId, archivedAt: null, job: { archivedAt: null }, createdAt: { gte: since }, ...(opts.jobIds ? { jobId: { in: opts.jobIds } } : {}) },
    select: { jobId: true, createdAt: true },
  });
  const out: Record<string, number[]> = {};
  for (const r of rows) {
    const day = Math.floor((r.createdAt.getTime() - since.getTime()) / 86_400_000);
    if (day < 0 || day >= days) continue;
    (out[r.jobId] ??= Array(days).fill(0))[day]++;
  }
  return out;
}
