import { Prisma, type Origin, type Stage, type Tier } from "@prisma/client";
import { db } from "@/lib/db";
import { jobScope } from "@/lib/team";
import { notFound, UserError } from "@/lib/data/errors";
import { requireJob } from "@/lib/data/jobs";
import { hireHandoff } from "@/lib/data/handoff";
import { checkInsFor } from "@/lib/data/checkins";
import { notify, notifyMoves } from "@/lib/data/notify";
import { secret } from "@/lib/ids";
import { styleLabel, timeOnAnswer } from "@/lib/provenance";
import { readQuestions } from "@/lib/forms";
import { readProbes } from "@/lib/probes";
import { DEFAULT_STEP_LABEL, effectiveSteps, findStep, readSteps, stepOf, stepToSave } from "@/lib/steps";

/**
 * Candidates, applications, stages and notes. userId first everywhere.
 * Applications carry archivedAt; every read excludes archived rows.
 */

export const STAGES: Stage[] = ["NEW", "SCREEN", "INTERVIEW", "OFFER", "HIRED", "REJECTED"];
export const TIERS: Tier[] = ["A", "B", "C"];

export function screeningPath(screenToken: string, formSlug: string) {
  return `/f/${formSlug}?t=${encodeURIComponent(screenToken)}`;
}

/** A name for comparing: case, accents, punctuation and spacing don't count. */
function nameKey(name: string) {
  return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Find a candidate by email in this workspace, or create them. */
export async function upsertCandidate(
  userId: string,
  input: { name: string; email: string; phone?: string; links?: string[] },
) {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError("That email address doesn't look right.");
  const name = input.name.trim();
  if (!name) throw new UserError("A candidate needs a name.");
  // An address folded in by mergeApplicants belongs to the person it was merged into.
  const existing =
    (await db.candidate.findUnique({ where: { userId_email: { userId, email } } })) ??
    (await db.candidate.findFirst({ where: { userId, otherEmails: { has: email } } }));
  if (existing) {
    const links = Array.from(new Set([...existing.links, ...(input.links ?? [])]));
    // The same email under a different name: keep the earlier one, so the page can say so.
    const otherNames =
      nameKey(existing.name) === nameKey(name)
        ? existing.otherNames
        : [...existing.otherNames.filter((n) => nameKey(n) !== nameKey(existing.name) && nameKey(n) !== nameKey(name)), existing.name].slice(-10);
    return db.candidate.update({
      where: { id: existing.id },
      data: { name, links, otherNames, ...(input.phone ? { phone: input.phone } : {}) },
    });
  }
  try {
    return await db.candidate.create({ data: { userId, name, email, phone: input.phone ?? "", links: input.links ?? [] } });
  } catch (e) {
    // Two posts for one new email at the same moment (a double tap): the other made them.
    if ((e as { code?: string })?.code !== "P2002") throw e;
    return db.candidate.findUniqueOrThrow({ where: { userId_email: { userId, email } } });
  }
}

/**
 * Add an applicant by hand: someone who applied inside a board (Upwork,
 * LinkedIn Easy Apply, an OLJ message), a referral, or someone you sourced.
 * Applying through an apply link does this automatically.
 */
export async function addApplicant(
  userId: string,
  input: { jobId: string; name: string; email: string; phone?: string; links?: string[]; source?: string; listingId?: string; note?: string; writtenBy?: "app" | "mcp" },
) {
  const job = await requireJob(userId, input.jobId);
  if (input.listingId) {
    const l = await db.listing.findFirst({ where: { id: input.listingId, userId, jobId: job.id } });
    if (!l) throw new UserError("That listing isn't one of this job's.");
  }
  const candidate = await upsertCandidate(userId, input);
  const already = await db.application.findUnique({ where: { jobId_candidateId: { jobId: job.id, candidateId: candidate.id } } });
  if (already && !already.archivedAt) throw new UserError(`${candidate.name} has already applied to this job (application ${already.id}).`);
  const app = already
    ? await db.application.update({ where: { id: already.id }, data: { archivedAt: null, stage: "NEW", step: null, source: input.source ?? "", listingId: input.listingId ?? null } })
    : await db.application.create({
        data: {
          userId,
          jobId: job.id,
          candidateId: candidate.id,
          listingId: input.listingId ?? null,
          source: input.source ?? "",
          screenToken: secret("scr"),
        },
      });
  if (input.note?.trim()) await db.note.create({ data: { userId, applicationId: app.id, body: input.note.trim(), writtenBy: input.writtenBy ?? "mcp" } });
  return { ...app, candidate };
}

export async function requireApplication(userId: string, applicationId: string) {
  const a = await db.application.findFirst({ where: { id: applicationId, userId, archivedAt: null, job: { archivedAt: null } } });
  if (!a) notFound("application");
  return a;
}

/**
 * Move an application to a stage, or to one of its job's own steps (by id or
 * name), which sets the stage that step sits in. A stage alone puts it on that
 * stage's first step.
 */
export async function moveStage(userId: string, applicationId: string, stage: Stage | undefined, step?: string) {
  if (stage !== undefined && !STAGES.includes(stage)) throw new UserError(`stage is one of ${STAGES.join(", ")}.`);
  const a = await requireApplication(userId, applicationId);
  if (step === undefined || step === "") {
    if (!stage) throw new UserError("Say which stage, or which of the job's stages by name.");
    const [moved] = await db.$transaction([
      db.application.update({ where: { id: a.id }, data: { stage, step: null } }),
      ...stageChanges(userId, [{ id: a.id, from: a.stage, to: stage }]),
    ]);
    notifyMoves(userId, [{ id: a.id, from: a.stage, to: stage }]);
    return { ...moved, stepLabel: await stepLabel(userId, moved) };
  }
  const job = await db.job.findFirst({ where: { id: a.jobId, userId }, select: { steps: true } });
  const steps = effectiveSteps(readSteps(job?.steps));
  const target = findStep(steps, step);
  if (!target) throw new UserError(`This job's stages are: ${steps.map((s) => s.label).join(", ")}. "${step}" isn't one.`);
  if (stage && stage !== target.stage) throw new UserError(`"${target.label}" is in ${target.stage}, not ${stage}. Give just the step.`);
  const [moved] = await db.$transaction([
    db.application.update({ where: { id: a.id }, data: { stage: target.stage, step: stepToSave(target) } }),
    ...stageChanges(userId, [{ id: a.id, from: a.stage, to: target.stage }]),
  ]);
  notifyMoves(userId, [{ id: a.id, from: a.stage, to: target.stage }]);
  return { ...moved, stepLabel: target.label };
}

/**
 * Move several applications at once, all or none: every id and the target are
 * checked before anything moves. A step is found by name in each one's own
 * job, so "Trial task" works across jobs that all have one.
 */
export async function moveMany(userId: string, applicationIds: string[], stage: Stage | undefined, step?: string) {
  const ids = Array.from(new Set(applicationIds.filter(Boolean)));
  if (!ids.length) throw new UserError("Name at least one application.");
  if (ids.length > 200) throw new UserError("Move at most 200 at a time.");
  if (stage !== undefined && !STAGES.includes(stage)) throw new UserError(`stage is one of ${STAGES.join(", ")}.`);
  if (!stage && !step) throw new UserError("Say which stage, or which of the job's stages by name.");
  const apps = await db.application.findMany({
    where: { id: { in: ids }, userId, archivedAt: null, job: { archivedAt: null } },
    select: { id: true, jobId: true, stage: true, step: true, candidate: { select: { name: true } }, job: { select: { title: true, steps: true } } },
  });
  if (apps.length !== ids.length) notFound("application");
  apps.sort((x, y) => ids.indexOf(x.id) - ids.indexOf(y.id));
  const plan = apps.map((a) => {
    if (!step) return { a, stage: stage!, step: null as string | null, label: DEFAULT_STEP_LABEL[stage!] };
    const steps = effectiveSteps(readSteps(a.job.steps));
    const target = findStep(steps, step);
    if (!target) throw new UserError(`${a.job.title} has no stage called "${step}". Its stages are: ${steps.map((s) => s.label).join(", ")}. Nothing was moved.`);
    if (stage && stage !== target.stage) throw new UserError(`"${target.label}" is in ${target.stage}, not ${stage}. Give just the step. Nothing was moved.`);
    return { a, stage: target.stage, step: stepToSave(target), label: target.label };
  });
  await db.$transaction([
    ...plan.map((p) => db.application.update({ where: { id: p.a.id }, data: { stage: p.stage, step: p.step } })),
    ...stageChanges(userId, plan.map((p) => ({ id: p.a.id, from: p.a.stage, to: p.stage }))),
  ]);
  notifyMoves(userId, plan.map((p) => ({ id: p.a.id, from: p.a.stage, to: p.stage })));
  return plan.map((p) => ({ id: p.a.id, name: p.a.candidate.name, jobId: p.a.jobId, stage: p.stage, step: p.label, was: { stage: p.a.stage, step: p.a.step } }));
}

/**
 * Put applications back on the stage and step they were on: the app's Undo
 * after a bulk move. Each entry is what moveMany returned as `was`. The step is
 * restored as saved, even if the job's steps changed in the seconds between.
 */
export async function restoreStages(userId: string, entries: { id: string; stage: Stage; step: string | null }[]) {
  if (!entries.length) return [];
  if (entries.length > 200) throw new UserError("Put back at most 200 at a time.");
  if (entries.some((e) => !STAGES.includes(e.stage))) throw new UserError(`stage is one of ${STAGES.join(", ")}.`);
  const apps = await db.application.findMany({ where: { id: { in: entries.map((e) => e.id) }, userId, archivedAt: null, job: { archivedAt: null } }, select: { id: true, stage: true } });
  if (apps.length !== new Set(entries.map((e) => e.id)).size) notFound("application");
  const now = new Map(apps.map((a) => [a.id, a.stage]));
  await db.$transaction([
    ...entries.map((e) => db.application.update({ where: { id: e.id }, data: { stage: e.stage, step: e.step } })),
    ...stageChanges(userId, entries.map((e) => ({ id: e.id, from: now.get(e.id)!, to: e.stage }))),
  ]);
  return entries.map((e) => e.id);
}

/** The StageChange rows for a set of moves, leaving out moves that stay within a stage. Run them in the same transaction as the move. */
export function stageChanges(userId: string, moves: { id: string; from: Stage; to: Stage }[]) {
  const real = moves.filter((m) => m.from !== m.to);
  return real.length ? [db.stageChange.createMany({ data: real.map((m) => ({ userId, applicationId: m.id, from: m.from, to: m.to })) })] : [];
}

async function stepLabel(userId: string, a: { jobId: string; stage: Stage; step: string | null }) {
  const job = await db.job.findFirst({ where: { id: a.jobId, userId }, select: { steps: true } });
  return stepOf(a, effectiveSteps(readSteps(job?.steps))).label;
}

/**
 * A note on an application. authorId is the person writing it (the owner or a
 * teammate), and any @name in it that matches a teammate who can open this
 * applicant becomes a mention, shown on that person's Today. A name matches a
 * teammate's first name or the part of their email before the @, any case.
 * An @name that matches nobody, or someone who can't open this applicant,
 * stays plain text and comes back in `unmatched`.
 */
export async function addNote(userId: string, applicationId: string, body: string, writtenBy: "app" | "mcp", authorId?: string) {
  const a = await requireApplication(userId, applicationId);
  if (!body.trim()) throw new UserError("The note is empty.");
  const { ids, unmatched } = await resolveMentions(userId, a.jobId, body, authorId);
  const note = await db.note.create({ data: { userId, applicationId: a.id, body: body.trim(), writtenBy, authorId: authorId ?? null, mentions: ids } });
  return { ...note, unmatched };
}

async function resolveMentions(userId: string, jobId: string, body: string, authorId?: string) {
  const asked = Array.from(new Set(Array.from(body.matchAll(/(?:^|[^\w@])@([\p{L}][\p{L}\d_.'-]*)/gu), (m) => m[1].replace(/[.'-]+$/, "").toLowerCase())));
  if (!asked.length) return { ids: [] as string[], unmatched: [] as string[] };
  const [owner, members] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true } }),
    db.membership.findMany({ where: { workspaceId: userId }, select: { userId: true, role: true, jobIds: true, user: { select: { name: true, email: true } } } }),
  ]);
  // Who could open this applicant: everyone but an interviewer, and a hiring manager only on their jobs.
  const people = [
    ...(owner ? [{ id: owner.id, name: owner.name, email: owner.email }] : []),
    ...members.filter((m) => m.role !== "INTERVIEWER" && (m.role !== "HIRING_MANAGER" || m.jobIds.includes(jobId))).map((m) => ({ id: m.userId, ...m.user })),
  ];
  const ids = new Set<string>();
  const unmatched: string[] = [];
  for (const word of asked) {
    const hit = people.filter((p) => p.name.trim().split(/\s+/)[0]?.toLowerCase() === word || p.email.split("@")[0].toLowerCase() === word);
    if (hit.length === 1) {
      if (hit[0].id !== authorId) ids.add(hit[0].id);
    } else unmatched.push(word);
  }
  return { ids: [...ids], unmatched };
}

/**
 * Notes that @mention this person in the last two weeks, newest first, for
 * their Today. personId is the signed-in person; userId the workspace. jobIds
 * narrows a hiring manager to their jobs, in case they were taken off one.
 */
export async function mentionsFor(userId: string, personId: string, opts: { jobIds?: string[]; now?: Date } = {}) {
  const since = new Date((opts.now ?? new Date()).getTime() - 14 * 24 * 3600 * 1000);
  const notes = await db.note.findMany({
    where: { userId, mentions: { has: personId }, createdAt: { gte: since }, application: { archivedAt: null, job: { archivedAt: null }, ...jobScope(undefined, opts.jobIds) } },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { id: true, body: true, authorId: true, writtenBy: true, createdAt: true, application: { select: { id: true, candidate: { select: { name: true } }, job: { select: { title: true } } } } },
  });
  const authors = await db.user.findMany({ where: { id: { in: notes.map((n) => n.authorId).filter((x): x is string => !!x) } }, select: { id: true, name: true, email: true } });
  const nameOf = new Map(authors.map((u) => [u.id, u.name.trim() || u.email]));
  return notes.map((n) => ({
    noteId: n.id,
    applicationId: n.application.id,
    candidate: n.application.candidate.name,
    job: n.application.job.title,
    by: (n.authorId && nameOf.get(n.authorId)) || "A teammate",
    viaClaude: n.writtenBy === "mcp",
    excerpt: n.body.length > 140 ? `${n.body.slice(0, 137)}…` : n.body,
    at: n.createdAt,
  }));
}

/**
 * Keep applications off Today and the daily brief until a time, or wake them
 * with null. Nothing else changes: they stay in every list and their stage.
 */
export async function snoozeMany(userId: string, applicationIds: string[], until: Date | null, now = new Date()) {
  const ids = Array.from(new Set(applicationIds.filter(Boolean)));
  if (!ids.length) throw new UserError("Name at least one application.");
  if (ids.length > 200) throw new UserError("Snooze at most 200 at a time.");
  if (until && Number.isNaN(until.getTime())) throw new UserError("until isn't a date. Use ISO 8601, e.g. 2026-12-21 or 2026-12-21T09:00:00+08:00.");
  if (until && until.getTime() <= now.getTime()) throw new UserError("until is in the past; give a later time, or null to wake them.");
  if (until && until.getTime() - now.getTime() > 180 * 24 * 3600 * 1000) throw new UserError("Snooze for six months at most.");
  const apps = await db.application.findMany({ where: { id: { in: ids }, userId, archivedAt: null, job: { archivedAt: null } }, select: { id: true, candidate: { select: { name: true } } } });
  if (apps.length !== ids.length) notFound("application");
  await db.application.updateMany({ where: { id: { in: ids }, userId }, data: { snoozedUntil: until } });
  return apps.map((a) => ({ id: a.id, name: a.candidate.name, snoozedUntil: until }));
}

export async function archiveApplication(userId: string, applicationId: string) {
  const a = await requireApplication(userId, applicationId);
  return db.application.update({ where: { id: a.id }, data: { archivedAt: new Date() } });
}

/** A per-application roll-up of how its written answers arrived. */
export type ProvenanceRollup = {
  written: number;
  typed: number;
  pasted: number;
  mixed: number;
  injected: number;
  unknown: number;
  likelyAi: number;
};

/** Written answers are the ones that carry telemetry; choice and number answers carry {}. */
function isWritten(a: { telemetry: unknown }) {
  return !!a.telemetry && typeof a.telemetry === "object" && Object.keys(a.telemetry).length > 0;
}

function rollup(answers: { origin: Origin; styleScore: number; value: string; telemetry: unknown }[]): ProvenanceRollup {
  const r: ProvenanceRollup = { written: 0, typed: 0, pasted: 0, mixed: 0, injected: 0, unknown: 0, likelyAi: 0 };
  for (const a of answers) {
    if (!isWritten(a) || !a.value.trim()) continue;
    r.written++;
    r[a.origin.toLowerCase() as "typed" | "pasted" | "mixed" | "injected" | "unknown"]++;
    if (a.styleScore >= 0.5) r.likelyAi++;
  }
  return r;
}

export type ApplicationListOptions = {
  jobId?: string;
  jobIds?: string[];
  stage?: Stage;
  listingId?: string;
  qualified?: boolean;
  tier?: Tier;
  /** Part of a name, an email or a job title, any case. */
  search?: string;
  sort?: "newest" | "tier";
  limit?: number;
  /** The nextCursor of the page before: rows after that applicant, in the same order. */
  cursor?: string;
};

function listWhere(userId: string, opts: ApplicationListOptions): Prisma.ApplicationWhereInput {
  const q = opts.search?.trim().slice(0, 100);
  return {
    userId,
    archivedAt: null,
    job: { archivedAt: null },
    ...jobScope(opts.jobId, opts.jobIds),
    ...(opts.stage ? { stage: opts.stage } : {}),
    ...(opts.listingId ? { listingId: opts.listingId } : {}),
    ...(opts.qualified !== undefined ? { qualified: opts.qualified } : {}),
    AND: [
      // A decided tier wins; a proposal counts only where nobody has decided.
      ...(opts.tier ? [{ OR: [{ tier: opts.tier }, { tier: null, proposedTier: opts.tier }] }] : []),
      ...(q
        ? [
            {
              OR: [
                { candidate: { name: { contains: q, mode: "insensitive" as const } } },
                { candidate: { email: { contains: q, mode: "insensitive" as const } } },
                { candidate: { otherEmails: { has: q.toLowerCase() } } },
                { job: { title: { contains: q, mode: "insensitive" as const } } },
              ],
            },
          ]
        : []),
    ],
  };
}

function listOrder(sort: ApplicationListOptions["sort"]): Prisma.ApplicationOrderByWithRelationInput[] {
  return sort === "tier"
    ? [
        { tier: { sort: "asc", nulls: "last" } },
        { proposedTier: { sort: "asc", nulls: "last" } },
        { proposedRank: { sort: "asc", nulls: "last" } },
        { createdAt: "desc" },
        { id: "asc" },
      ]
    : [{ createdAt: "desc" }, { id: "asc" }];
}

/**
 * The applicants before and after this one in a list with these options, for
 * stepping through a review with J and K. Works anywhere in the list: next and
 * previous come from the row itself, not from a page of ids. The position is
 * counted up to 2,000 rows in; past that it's null and only next and previous show.
 */
export async function applicationNeighbors(userId: string, applicationId: string, opts: ApplicationListOptions = {}) {
  const where = listWhere(userId, opts);
  const orderBy = listOrder(opts.sort);
  // Most reviews start near the top of the list, so the first 2,000 ids in list
  // order usually hold this applicant and both neighbours: one plain sorted read.
  // Prisma's cursor over nullable sort keys becomes a query that reads the whole
  // list twice, so it is only the fallback for an applicant further down.
  const [here, count, top] = await Promise.all([
    db.application.findFirst({ where: { ...where, id: applicationId }, select: { id: true } }),
    db.application.count({ where }),
    db.application.findMany({ where, orderBy, select: { id: true }, take: POSITION_LIMIT + 1 }),
  ]);
  if (!here) return { prev: null, next: null, position: null, count };
  const i = top.findIndex((r) => r.id === applicationId);
  if (i >= 0 && i + 1 < POSITION_LIMIT) {
    return { prev: i > 0 ? top[i - 1].id : null, next: top[i + 1]?.id ?? null, position: i + 1, count };
  }
  const at = { cursor: { id: applicationId }, select: { id: true } } as const;
  const [before, after] = await Promise.all([
    // Itself and up to 2,000 before it, in list order: the last but one is previous.
    db.application.findMany({ where, orderBy, ...at, take: -POSITION_LIMIT }),
    db.application.findMany({ where, orderBy, ...at, skip: 1, take: 1 }),
  ]);
  return {
    prev: before.length > 1 ? before[before.length - 2].id : null,
    next: after[0]?.id ?? null,
    position: before.length < POSITION_LIMIT ? before.length : null,
    count,
  };
}

const POSITION_LIMIT = 2000;

/**
 * A page of applicants. `limit` rows (100 unless raised, 500 at most); when
 * there are more, nextCursor names the last one, and passing it back as
 * `cursor` with the same filters gives the rows after it. The cursor is an
 * applicant id: it must be one of this workspace's, and if that applicant has
 * since been archived the next page starts where it stood.
 */
export async function listApplications(userId: string, opts: ApplicationListOptions = {}) {
  const { where, take, page } = await pageOf(userId, opts);
  const [total, rows] = await Promise.all([
    db.application.count({ where }),
    db.application.findMany({
      where,
      ...page,
      include: {
        candidate: { select: { name: true, email: true } },
        job: { select: { title: true, steps: true } },
        listing: { select: { board: true, variant: true } },
        submissions: { select: { points: true, pointsMax: true, answers: { select: { origin: true, styleScore: true, value: true, telemetry: true } } } },
      },
    }),
  ]);
  const more = rows.length > take;
  const shown = rows.slice(0, take);
  return {
    total,
    nextCursor: more ? shown[shown.length - 1].id : null,
    applications: shown.map((a) => ({
      points: sumPoints(a.submissions),
      id: a.id,
      jobId: a.jobId,
      job: a.job.title,
      candidate: a.candidate.name,
      email: a.candidate.email,
      stage: a.stage,
      ...(({ id, label }) => ({ step: label, stepId: id }))(stepOf(a, effectiveSteps(readSteps(a.job.steps)))),
      qualified: a.qualified,
      ...tierView(a),
      source: a.listing ? `${a.listing.board} ${a.listing.variant}` : a.source || "added by hand",
      appliedAt: a.createdAt,
      provenance: rollup(a.submissions.flatMap((s) => s.answers)),
    })),
  };
}

async function pageOf(userId: string, opts: ApplicationListOptions) {
  const where = listWhere(userId, opts);
  const take = Math.max(1, Math.min(opts.limit ?? 100, 500));
  if (opts.cursor && !(await db.application.findFirst({ where: { id: opts.cursor, userId }, select: { id: true } }))) {
    throw new UserError("That cursor isn't an applicant in this workspace. Start again without it.");
  }
  const page = { orderBy: listOrder(opts.sort), take: take + 1, ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}) };
  return { where, take, page };
}

/**
 * The same list and paging as listApplications with a few fields a row: who,
 * which job, stage, tier, when. No provenance, so no answers are read; for an
 * assistant skimming hundreds of people, about a fifth of the tokens.
 */
export async function listApplicationsCompact(userId: string, opts: ApplicationListOptions = {}) {
  const { where, take, page } = await pageOf(userId, opts);
  const [total, rows] = await Promise.all([
    db.application.count({ where }),
    db.application.findMany({
      where,
      ...page,
      select: { id: true, jobId: true, stage: true, tier: true, proposedTier: true, createdAt: true, candidate: { select: { name: true } }, job: { select: { title: true } } },
    }),
  ]);
  const more = rows.length > take;
  const shown = rows.slice(0, take);
  return {
    total,
    nextCursor: more ? shown[shown.length - 1].id : null,
    applications: shown.map((a) => ({
      id: a.id,
      jobId: a.jobId,
      job: a.job.title,
      candidate: a.candidate.name,
      stage: a.stage,
      effectiveTier: a.tier ?? a.proposedTier,
      tierIsProposal: !a.tier && !!a.proposedTier,
      appliedAt: a.createdAt,
    })),
  };
}

/** Points across an application's forms, or null when none of its questions score. A starting rank, never a verdict. */
export function sumPoints(subs: { points: number | null; pointsMax: number | null }[]) {
  const scored = subs.filter((s) => s.points != null && s.pointsMax != null);
  if (!scored.length) return null;
  return { score: scored.reduce((n, s) => n + s.points!, 0), max: scored.reduce((n, s) => n + s.pointsMax!, 0) };
}

/**
 * One application whole: the candidate, where they came from, every form they
 * filled in with every answer and how it arrived, knockouts missed, and notes.
 */
export async function getApplication(userId: string, applicationId: string, opts: { jobIds?: string[] } = {}) {
  const a = await db.application.findFirst({
    where: { id: applicationId, userId, archivedAt: null, job: { archivedAt: null } },
    include: {
      candidate: true,
      job: { select: { id: true, title: true, steps: true } },
      listing: { select: { id: true, board: true, variant: true, title: true } },
      notes: { orderBy: { createdAt: "asc" } },
      messages: { orderBy: { createdAt: "asc" } },
      submissions: {
        orderBy: { createdAt: "asc" },
        include: {
          form: { select: { id: true, name: true, kind: true, questions: true } },
          // Never `data`: see the Upload model.
          answers: { include: { uploads: { select: { id: true, filename: true, mimeType: true, size: true } } } },
        },
      },
    },
  });
  if (!a) notFound("application");
  const answers = a.submissions.flatMap((s) => s.answers);
  const steps = effectiveSteps(readSteps(a.job.steps));
  // The same person on other roles: one Candidate per email per workspace. A
  // narrow role sees only the jobs it reaches (jobIds), so it can't learn of others.
  // Everything else needs only the row above, so it's read side by side.
  const [others, signals, referrer, handoff, checkIns] = await Promise.all([
    db.application.findMany({
      where: { userId, candidateId: a.candidateId, id: { not: a.id }, archivedAt: null, job: { archivedAt: null }, ...(opts.jobIds ? { jobId: { in: opts.jobIds } } : {}) },
      select: { id: true, stage: true, createdAt: true, job: { select: { id: true, title: true } } },
      orderBy: { createdAt: "desc" },
    }),
    applicantSignals(userId, a, opts.jobIds),
    a.referredById ? db.user.findUnique({ where: { id: a.referredById }, select: { name: true, email: true } }) : null,
    a.stage === "HIRED" ? hireHandoff(userId, a.id) : null,
    a.stage === "HIRED" ? checkInsFor(userId, a.id) : null,
  ]);
  return {
    id: a.id,
    stage: a.stage,
    /** Which of the job's own stages it's on; the stage's usual name when the job has none of its own. */
    step: stepOf(a, steps).label,
    stepId: stepOf(a, steps).id,
    /** The job's stages in order, for moving it. */
    jobSteps: steps,
    qualified: a.qualified,
    ...tierView(a),
    /** Off Today and the daily brief until then; null when awake. */
    snoozedUntil: a.snoozedUntil && a.snoozedUntil > new Date() ? a.snoozedUntil : null,
    appliedAt: a.createdAt,
    /** Set when the applicant withdrew from their status page; they were moved to REJECTED then. */
    withdrawnAt: a.withdrawnAt,
    job: { id: a.job.id, title: a.job.title },
    listing: a.listing,
    source: a.source,
    /** The teammate whose referral link they applied through. */
    referredBy: a.referredById ? (referrer ? referrer.name || referrer.email : "A former teammate") : null,
    /** Only once HIRED: what's left after the hire, worked out from the record (offer, start date, welcome, job closed, others told). */
    handoff,
    /** Only once HIRED: the 30, 60 and 90-day check-ins, recorded or due. */
    checkIns,
    /** The talent-pool box on the apply form: true ticked, false left unticked, null never asked. */
    poolConsent: a.poolConsent,
    /** The debrief's call, once the team made it (debrief tool). */
    debriefCall: a.debriefCall ? { call: a.debriefCall, reason: a.debriefReason, by: a.debriefBy, at: a.debriefAt } : null,
    /** Points from the forms' points per answer: a starting rank from the rubric, never a verdict. */
    points: sumPoints(a.submissions),
    candidate: { id: a.candidate.id, name: a.candidate.name, email: a.candidate.email, phone: a.candidate.phone, links: a.candidate.links, otherEmails: a.candidate.otherEmails },
    /** Things worth a closer look: answers word for word the same as another applicant's, and contact details shared with someone under another name. Observations, never a verdict. */
    signals,
    /** The same person's applications to other roles (matched by email), newest first. */
    alsoAppliedTo: others.map((o) => ({ applicationId: o.id, jobId: o.job.id, jobTitle: o.job.title, stage: o.stage, appliedAt: o.createdAt })),
    screenToken: a.screenToken,
    provenance: rollup(answers),
    /** Follow-up questions saved for this applicant, in order; index is what mark_probe takes. */
    probes: readProbes(a.probes),
    /** The read-only link, when it is on. */
    sharePath: a.shareSlug ? `/s/${a.shareSlug}` : null,
    submissions: a.submissions.map((s) => {
      // The question's type as the form has it now; a question since removed reads as untyped.
      const types = new Map(readQuestions(s.form.questions).map((q) => [q.id, q.type]));
      return {
        id: s.id,
        form: { id: s.form.id, name: s.form.name, kind: s.form.kind },
        submittedAt: s.createdAt,
        durationMs: s.durationMs,
        recorded: s.recorded,
        failedKnockouts: s.failed,
        points: s.points != null ? { score: s.points, max: s.pointsMax } : null,
        answers: s.answers.map((x) => ({
          questionId: x.questionId,
          question: x.label,
          answer: x.value,
          origin: x.origin,
          pastedShare: x.pastedShare,
          summary: (x.telemetry as { summary?: string })?.summary ?? "",
          style: { score: x.styleScore, label: styleLabel(x.styleScore), signals: x.styleSignals },
          files: x.uploads,
          // Work samples only: how long they spent in the box. Time in the box, never a verdict.
          timeSpent: types.get(x.questionId) === "task" ? timeOnAnswer(x.telemetry) : null,
        })),
      };
    }),
    notes: a.notes.map((n) => ({ id: n.id, body: n.body, writtenBy: n.writtenBy, at: n.createdAt })),
    messages: a.messages.map((m) => ({
      id: m.id,
      kind: m.kind,
      status: m.status,
      subject: m.subject,
      body: m.body,
      writtenBy: m.writtenBy,
      sentVia: m.sentVia,
      sendError: m.sendError,
      /** email, whatsapp or sms. */
      channel: m.channel,
      /** The interview it's about; sent from the mailbox, it carried the calendar invite. */
      interviewId: m.interviewId,
      createdAt: m.createdAt,
      sentAt: m.sentAt,
      /** A draft scheduled to go from the mailbox by itself at this time. */
      sendAt: m.sendAt,
    })),
  };
}

// ---------------------------------------------------------------------------
// Signals: copied answers, shared contact details, other names
// ---------------------------------------------------------------------------

/** Answers shorter than this are too likely to match by chance ("Yes, full time."). */
const COPY_MIN_WORDS = 12;

/**
 * The same text, compared without case, punctuation or spacing. Postgres-side, so both sides normalize alike.
 * Its md5 is indexed per workspace (migration 20261216120000_signal_indexes), so a lookup is an index probe
 * rather than a pass over every answer; change the expression there too or the index goes unused.
 */
const normalized = (col: Prisma.Sql) => Prisma.sql`btrim(regexp_replace(lower(${col}), '[^[:alnum:]]+', ' ', 'g'))`;
const normalizedKey = (col: Prisma.Sql) => Prisma.sql`md5(${normalized(col)})`;

/** One inbox: case is already gone; a +tag never counts, and neither do dots at Gmail. Indexed, like phoneKey: keep both in step with that migration. */
const inboxKey = (col: Prisma.Sql) =>
  Prisma.sql`CASE WHEN split_part(${col}, '@', 2) IN ('gmail.com', 'googlemail.com')
    THEN replace(split_part(split_part(${col}, '@', 1), '+', 1), '.', '') || '@gmail.com'
    ELSE split_part(split_part(${col}, '@', 1), '+', 1) || '@' || split_part(${col}, '@', 2) END`;

/** The last nine digits of a phone number, so +63 917… and 0917… match. Under seven digits is too short to mean anything. */
const phoneKey = (col: Prisma.Sql) => Prisma.sql`right(regexp_replace(${col}, '[^0-9]', '', 'g'), 9)`;

type OtherApplicant = { applicationId: string; name: string; jobTitle: string; appliedAt: Date };

/**
 * What a reviewer should look at twice, and why, in plain sentences. Each one
 * is an observation with an innocent reading beside it: two applicants can
 * share a household phone, a bootcamp's template answer, or a recruiter's
 * inbox. Nothing here changes a tier or a stage, and no tool or copy calls
 * anyone a cheat. Only other applicants in jobs this seat reaches are named.
 */
async function applicantSignals(
  userId: string,
  a: { id: string; candidateId: string; candidate: { email: string; phone: string; otherNames: string[] }; submissions: { answers: { id: string; questionId: string; label: string; value: string; telemetry: unknown }[] }[] },
  jobIds?: string[],
) {
  const reach = jobIds ? Prisma.sql`AND ap."jobId" IN (${jobIds.length ? Prisma.join(jobIds) : Prisma.sql`NULL`})` : Prisma.empty;
  const candidates = a.submissions
    .flatMap((s) => s.answers)
    .filter((x) => isWritten(x) && x.value.trim().split(/\s+/).length >= COPY_MIN_WORDS);
  const [copied, shared] = await Promise.all([
    candidates.length
    ? db.$queryRaw<(OtherApplicant & { answerId: string })[]>`
        SELECT src.id AS "answerId", m."applicationId", m."name", m."jobTitle", m."appliedAt"
        FROM "Answer" src
        -- Per answer, so each one is an index probe on its normalized md5, however common the text.
        CROSS JOIN LATERAL (
          SELECT ap.id AS "applicationId", c.name AS "name", j.title AS "jobTitle", ap."createdAt" AS "appliedAt"
          FROM "Answer" o
          JOIN "Submission" s ON s.id = o."submissionId"
          JOIN "Application" ap ON ap.id = s."applicationId"
          JOIN "Candidate" c ON c.id = ap."candidateId"
          JOIN "Job" j ON j.id = ap."jobId"
          WHERE o."userId" = ${userId} AND ${normalizedKey(Prisma.sql`o.value`)} = ${normalizedKey(Prisma.sql`src.value`)}
            AND o.id <> src.id AND ${normalized(Prisma.sql`o.value`)} = ${normalized(Prisma.sql`src.value`)}
            AND ap."candidateId" <> ${a.candidateId} AND ap."archivedAt" IS NULL AND j."archivedAt" IS NULL ${reach}
          ORDER BY ap."createdAt" ASC
          LIMIT 50
        ) m
        WHERE src."userId" = ${userId} AND src.id IN (${Prisma.join(candidates.map((x) => x.id))})
        ORDER BY m."appliedAt" ASC
        LIMIT 50`
    : [],
  db.$queryRaw<(OtherApplicant & { samePhone: boolean; sameInbox: boolean })[]>`
    SELECT DISTINCT ON (c.id) ap.id AS "applicationId", c.name AS "name", j.title AS "jobTitle", ap."createdAt" AS "appliedAt",
      (length(regexp_replace(${a.candidate.phone}, '[^0-9]', '', 'g')) >= 7 AND ${phoneKey(Prisma.sql`c.phone`)} = ${phoneKey(Prisma.sql`${a.candidate.phone}`)}) AS "samePhone",
      (${inboxKey(Prisma.sql`c.email`)} = ${inboxKey(Prisma.sql`${a.candidate.email}`)}) AS "sameInbox"
    FROM "Candidate" c
    JOIN "Application" ap ON ap."candidateId" = c.id AND ap."userId" = ${userId} AND ap."archivedAt" IS NULL
    JOIN "Job" j ON j.id = ap."jobId" AND j."archivedAt" IS NULL
    WHERE c."userId" = ${userId} AND c.id <> ${a.candidateId} ${reach}
      AND (
        (length(regexp_replace(${a.candidate.phone}, '[^0-9]', '', 'g')) >= 7 AND ${phoneKey(Prisma.sql`c.phone`)} = ${phoneKey(Prisma.sql`${a.candidate.phone}`)})
        OR ${inboxKey(Prisma.sql`c.email`)} = ${inboxKey(Prisma.sql`${a.candidate.email}`)}
      )
    ORDER BY c.id, ap."createdAt" DESC
    LIMIT 20`,
  ]);

  const byAnswer = new Map<string, OtherApplicant[]>();
  for (const r of copied) byAnswer.set(r.answerId, [...(byAnswer.get(r.answerId) ?? []), r]);
  const copiedAnswers = candidates
    .filter((x) => byAnswer.has(x.id))
    .map((x) => ({ questionId: x.questionId, question: x.label, sameAs: byAnswer.get(x.id)!.map(({ applicationId, name, jobTitle, appliedAt }) => ({ applicationId, name, jobTitle, appliedAt })) }));

  const notes: string[] = [];
  for (const c of copiedAnswers) {
    const who = names(c.sameAs.map((o) => o.name));
    notes.push(`Their answer to "${clip(c.question)}" is word for word the same as ${who}'s. Likely copied from a shared source, such as a template, a forum or another applicant; ask them to talk it through.`);
  }
  for (const o of shared) {
    const what = o.samePhone && o.sameInbox ? "phone number and email inbox" : o.samePhone ? "phone number" : "email inbox";
    notes.push(`Same ${what} as ${o.name} (${o.jobTitle}). Possibly the same person under another name, or a shared ${o.samePhone ? "phone" : "inbox"}.`);
  }
  if (a.candidate.otherNames.length) notes.push(`This email address has also applied as ${names(a.candidate.otherNames)}.`);

  return {
    copiedAnswers,
    sharedContact: shared.map(({ applicationId, name, jobTitle, appliedAt, samePhone, sameInbox }) => ({ applicationId, name, jobTitle, appliedAt, samePhone, sameInbox })),
    otherNames: a.candidate.otherNames,
    /** One sentence per signal, for a reviewer. Never shown to the applicant. */
    notes,
  };
}

function clip(s: string) {
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
}

function names(list: string[]) {
  const u = Array.from(new Set(list));
  if (u.length <= 2) return u.join(" and ");
  return `${u.slice(0, 2).join(", ")} and ${u.length - 2} other${u.length === 3 ? "" : "s"}`;
}

// ---------------------------------------------------------------------------
// Tiers
// ---------------------------------------------------------------------------

type TierRow = {
  tier: Tier | null;
  tierReason: string;
  tierBy: string;
  proposedTier: Tier | null;
  proposedReason: string;
  proposedRank: number | null;
};

/**
 * The tier as every caller sees it: the person's decision when there is one,
 * the assistant's proposal beside it, and which of the two `effective` is.
 */
export function tierView(a: TierRow) {
  return {
    tier: a.tier,
    tierReason: a.tierReason,
    tierBy: a.tierBy || null,
    proposal: a.proposedTier ? { tier: a.proposedTier, reason: a.proposedReason, rank: a.proposedRank } : null,
    effectiveTier: a.tier ?? a.proposedTier,
    tierIsProposal: !a.tier && !!a.proposedTier,
  };
}

/**
 * An assistant's ranking of a job's applicants, strongest first. Saves each
 * one as a PROPOSAL: it never touches a tier a person decided. The order given
 * is the rank; applicants of the job left out of this ranking lose their old
 * rank (their proposed tier stays), so ranks always come from one pass.
 */
export async function proposeTiers(
  userId: string,
  jobId: string,
  rankings: { applicationId: string; tier: Tier; reason: string }[],
) {
  const job = await requireJob(userId, jobId);
  if (!rankings.length) throw new UserError("Rank at least one applicant.");
  const ids = rankings.map((r) => r.applicationId);
  if (new Set(ids).size !== ids.length) throw new UserError("Each applicant can appear once in a ranking.");
  for (const r of rankings) {
    if (!TIERS.includes(r.tier)) throw new UserError(`tier is A, B or C (got ${r.tier}).`);
    if ((r.reason ?? "").trim().length < 15) throw new UserError(`Give a real reason for ${r.applicationId}: what in their application puts them in tier ${r.tier}.`);
  }
  const found = await db.application.findMany({ where: { userId, jobId: job.id, archivedAt: null, id: { in: ids } }, select: { id: true, tier: true, proposedTier: true } });
  const missing = ids.filter((id) => !found.some((f) => f.id === id));
  if (missing.length) throw new UserError(`Not applicants of this job: ${missing.join(", ")}.`);
  const now = new Date();
  await db.$transaction([
    db.application.updateMany({ where: { userId, jobId: job.id, id: { notIn: ids } }, data: { proposedRank: null } }),
    ...rankings.map((r, i) =>
      db.application.update({
        where: { id: r.applicationId },
        data: { proposedTier: r.tier, proposedReason: r.reason.trim(), proposedRank: i + 1, proposedAt: now },
      }),
    ),
  ]);
  // Newly proposed A, on someone nobody has decided yet.
  const newA = rankings.filter((r) => r.tier === "A" && found.some((f) => f.id === r.applicationId && f.tier === null && f.proposedTier !== "A"));
  if (newA.length) notify(userId, { event: "a_tier", applicationIds: newA.map((r) => r.applicationId) });
  const decided = await db.application.findMany({ where: { id: { in: ids }, tier: { not: null } }, select: { id: true, tier: true } });
  return { ranked: rankings.length, alreadyDecided: decided.map((d) => ({ applicationId: d.id, tier: d.tier })) };
}

/**
 * The person's decision. Pass null to clear it, which makes the proposal (if
 * any) the effective tier again.
 */
/** Put a tier back exactly as it was, reason and author included: the app's Undo after a tier click. */
export async function restoreTier(
  userId: string,
  applicationId: string,
  was: { tier: Tier | null; reason: string; by: string },
) {
  const a = await requireApplication(userId, applicationId);
  if (was.tier !== null && !TIERS.includes(was.tier)) throw new UserError("tier is A, B or C.");
  if (was.tier === null) return db.application.update({ where: { id: a.id }, data: { tier: null, tierReason: "", tierBy: "", tierAt: null } });
  return db.application.update({
    where: { id: a.id },
    data: {
      tier: was.tier,
      tierReason: was.reason.slice(0, 2000),
      tierBy: was.by === "mcp" ? "mcp" : "app",
      tierAt: new Date(),
    },
  });
}

export async function setTier(userId: string, applicationId: string, tier: Tier | null, reason: string, by: "app" | "mcp") {
  const a = await requireApplication(userId, applicationId);
  if (tier !== null && !TIERS.includes(tier)) throw new UserError("tier is A, B or C.");
  const saved = await db.application.update({
    where: { id: a.id },
    data: tier === null ? { tier: null, tierReason: "", tierBy: "", tierAt: null } : { tier, tierReason: reason.trim(), tierBy: by, tierAt: new Date() },
  });
  if (tier === "A" && a.tier !== "A") notify(userId, { event: "a_tier", applicationIds: [a.id] });
  return saved;
}

/**
 * Decide one tier for several applicants at once, all or none: every id is
 * checked first. Returns what each had before, for the app's Undo.
 */
export async function setTierMany(userId: string, applicationIds: string[], tier: Tier | null, reason: string, by: "app" | "mcp") {
  const ids = Array.from(new Set(applicationIds.filter(Boolean)));
  if (!ids.length) throw new UserError("Name at least one application.");
  if (ids.length > 200) throw new UserError("Set at most 200 at a time.");
  if (tier !== null && !TIERS.includes(tier)) throw new UserError("tier is A, B or C.");
  const apps = await db.application.findMany({
    where: { id: { in: ids }, userId, archivedAt: null, job: { archivedAt: null } },
    select: { id: true, tier: true, tierReason: true, tierBy: true, candidate: { select: { name: true } } },
  });
  if (apps.length !== ids.length) notFound("application");
  const data = tier === null ? { tier: null, tierReason: "", tierBy: "", tierAt: null } : { tier, tierReason: reason.trim(), tierBy: by, tierAt: new Date() };
  await db.application.updateMany({ where: { id: { in: ids }, userId }, data });
  return apps.map((a) => ({ id: a.id, name: a.candidate.name, tier, was: { tier: a.tier, reason: a.tierReason, by: a.tierBy } }));
}

/** Put several tiers back as they were: the app's Undo after a bulk tier. */
export async function restoreTiers(userId: string, entries: { id: string; was: { tier: Tier | null; reason: string; by: string } }[]) {
  if (entries.length > 200) throw new UserError("Put back at most 200 at a time.");
  for (const e of entries) await restoreTier(userId, e.id, e.was);
  return entries.length;
}

/**
 * Take applications out of every list without deleting them, or bring them
 * back with restore. Archived applications keep everything; a backup and the
 * lists leave them out, and a data request or deletion still covers them.
 * Restoring is the one read here that must find archived rows, so it filters
 * on archivedAt not null instead of excluding them.
 */
export async function archiveMany(userId: string, applicationIds: string[], restore = false) {
  const ids = Array.from(new Set(applicationIds.filter(Boolean)));
  if (!ids.length) throw new UserError("Name at least one application.");
  if (ids.length > 200) throw new UserError("Archive at most 200 at a time.");
  const apps = await db.application.findMany({
    where: { id: { in: ids }, userId, archivedAt: restore ? { not: null } : null, job: { archivedAt: null } },
    select: { id: true, jobId: true, candidate: { select: { name: true } } },
  });
  if (apps.length !== ids.length) throw new UserError(restore ? "Some of those aren't archived applications in this workspace." : "No application with that id in this workspace, or it's already archived.");
  await db.application.updateMany({ where: { id: { in: ids }, userId }, data: { archivedAt: restore ? null : new Date() } });
  return apps.map((a) => ({ id: a.id, name: a.candidate.name, jobId: a.jobId }));
}

/** Make the assistant's proposal the decision, as it stands. */
export async function acceptProposal(userId: string, applicationId: string) {
  const a = await requireApplication(userId, applicationId);
  if (!a.proposedTier) throw new UserError("There's no proposal to accept.");
  return setTier(userId, a.id, a.proposedTier, a.proposedReason, "app");
}

/**
 * The four numbers at the top of Jobs, counted in the database: everyone,
 * this week, A tier still open (a decided tier wins over a proposal), and
 * proposals nobody has decided.
 */
export async function applicationCounts(userId: string, opts: { jobIds?: string[]; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const base: Prisma.ApplicationWhereInput = { userId, archivedAt: null, job: { archivedAt: null }, ...jobScope(undefined, opts.jobIds) };
  const [total, thisWeek, aTierOpen, undecided] = await Promise.all([
    db.application.count({ where: base }),
    db.application.count({ where: { ...base, createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } } }),
    db.application.count({ where: { ...base, stage: { notIn: ["REJECTED", "HIRED"] }, OR: [{ tier: "A" }, { tier: null, proposedTier: "A" }] } }),
    db.application.count({ where: { ...base, tier: null, proposedTier: { not: null } } }),
  ]);
  return { total, thisWeek, aTierOpen, undecided };
}

/**
 * Fold one applicant into another: the same person who applied under two
 * email addresses. Everything the duplicate has moves to the person kept:
 * their applications to other jobs, and, where both applied to the same job,
 * the duplicate's answers, notes, messages, interviews, references and stage
 * history join the kept application, whose stage and tier stand. The
 * duplicate's address is kept on the person (otherEmails), so their replies
 * still file and a new application from it joins them. A person decides this;
 * nothing merges anyone automatically. dryRun says what would happen.
 */
export async function mergeApplicants(
  userId: string,
  keepApplicationId: string,
  duplicateApplicationId: string,
  opts: { dryRun?: boolean; writtenBy?: "app" | "mcp"; authorId?: string } = {},
) {
  if (keepApplicationId === duplicateApplicationId) throw new UserError("Those are the same application. Give the one to keep and the one to fold into it.");
  const load = (id: string) =>
    db.application.findFirst({
      where: { id, userId, archivedAt: null, job: { archivedAt: null } },
      select: { id: true, candidate: true, job: { select: { title: true } } },
    });
  const [keep, dup] = await Promise.all([load(keepApplicationId), load(duplicateApplicationId)]);
  if (!keep || !dup) notFound("application");
  if (keep.candidate.id === dup.candidate.id) throw new UserError(`Both applications are already ${keep.candidate.name}'s; there's nothing to merge.`);
  const appsOf = (candidateId: string) =>
    db.application.findMany({
      where: { userId, candidateId },
      select: { id: true, jobId: true, job: { select: { title: true } }, _count: { select: { offers: true } } },
    });
  const [keepApps, dupApps] = await Promise.all([appsOf(keep.candidate.id), appsOf(dup.candidate.id)]);
  const keepByJob = new Map(keepApps.map((a) => [a.jobId, a]));
  const moves = dupApps.filter((a) => !keepByJob.has(a.jobId));
  const folds = dupApps.filter((a) => keepByJob.has(a.jobId)).map((a) => ({ from: a, into: keepByJob.get(a.jobId)! }));
  const clash = folds.find((f) => f.from._count.offers && f.into._count.offers);
  if (clash)
    throw new UserError(
      `Both have offers for ${clash.from.job.title}, and an applicant keeps one offer history per job. Delete the offer that's wrong first (it's on the applicant's page), then merge.`,
    );
  const c = keep.candidate;
  const d = dup.candidate;
  const summary = {
    keep: { name: c.name, email: c.email },
    foldIn: { name: d.name, email: d.email },
    /** Their applications to jobs the kept person hadn't applied to: they move across as they are. */
    moved: moves.map((a) => a.job.title),
    /** Jobs both applied to: the duplicate's record joins the kept application, and the duplicate application goes. */
    joined: folds.map((f) => f.from.job.title),
    saved: !opts.dryRun,
  };
  if (opts.dryRun) return summary;

  const otherEmails = Array.from(new Set([...c.otherEmails, d.email, ...d.otherEmails].filter((e) => e !== c.email)));
  const otherNames = Array.from(new Set([...c.otherNames, ...d.otherNames, d.name].filter((n) => nameKey(n) !== nameKey(c.name)))).slice(-10);
  const ops: Prisma.PrismaPromise<unknown>[] = [];
  for (const a of moves) {
    ops.push(db.application.update({ where: { id: a.id }, data: { candidateId: c.id } }));
    ops.push(db.submission.updateMany({ where: { userId, applicationId: a.id }, data: { candidateId: c.id } }));
  }
  for (const { from, into } of folds) {
    const move = { where: { userId, applicationId: from.id }, data: { applicationId: into.id } };
    ops.push(db.submission.updateMany({ where: move.where, data: { applicationId: into.id, candidateId: c.id } }));
    ops.push(db.note.updateMany(move), db.message.updateMany(move), db.interview.updateMany(move), db.offer.updateMany(move));
    ops.push(db.reference.updateMany(move), db.stageChange.updateMany({ where: { applicationId: from.id }, data: { applicationId: into.id } }));
    ops.push(db.toolCall.updateMany(move));
    ops.push(db.application.delete({ where: { id: from.id } }));
  }
  ops.push(
    db.candidate.update({
      where: { id: c.id },
      data: {
        otherEmails,
        otherNames,
        links: Array.from(new Set([...c.links, ...d.links])),
        ...(!c.phone && d.phone ? { phone: d.phone } : {}),
        ...(!c.timeZone && d.timeZone ? { timeZone: d.timeZone } : {}),
      },
    }),
    db.candidate.delete({ where: { id: d.id } }),
    db.note.create({
      data: {
        userId,
        applicationId: keep.id,
        body: `Merged in ${d.name} (${d.email}), the same person under another address.${moves.length ? ` Their applications to ${moves.map((a) => a.job.title).join(", ")} moved here.` : ""}${folds.length ? ` Their record for ${folds.map((f) => f.from.job.title).join(", ")} joined this one.` : ""}`,
        writtenBy: opts.writtenBy ?? "mcp",
        authorId: opts.authorId ?? null,
      },
    }),
  );
  await db.$transaction(ops);
  return summary;
}

/**
 * The talent pool for a job: people who applied to your other jobs, did well
 * (tier A or B, decided or proposed, or reached an interview) and weren't
 * hired, whose application there is over (rejected, or the job closed). One
 * row per person, their strongest past application. Leaves out anyone already
 * in this job, anyone who withdrew, and anyone hired anywhere.
 */
export async function talentPool(userId: string, jobId: string, opts: { limit?: number } = {}) {
  const job = await requireJob(userId, jobId);
  const rows = await db.application.findMany({
    where: {
      userId,
      archivedAt: null,
      jobId: { not: job.id },
      withdrawnAt: null,
      job: { archivedAt: null },
      AND: [
        // They unticked the talent-pool box on that application: not offered again.
        // Spelled out because `not: false` in SQL also drops the NULLs (never asked).
        { OR: [{ poolConsent: null }, { poolConsent: true }] },
        { OR: [{ stage: "REJECTED" }, { job: { status: "CLOSED" }, stage: { not: "HIRED" } }] },
        {
          OR: [
            { tier: { in: ["A", "B"] } },
            { tier: null, proposedTier: { in: ["A", "B"] } },
            { stageChanges: { some: { to: { in: ["INTERVIEW", "OFFER"] } } } },
          ],
        },
      ],
      candidate: {
        applications: {
          none: { OR: [{ jobId: job.id, archivedAt: null }, { stage: "HIRED", archivedAt: null }, { withdrawnAt: { not: null } }] },
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: {
      id: true,
      tier: true,
      proposedTier: true,
      stage: true,
      createdAt: true,
      poolConsent: true,
      job: { select: { title: true } },
      candidate: { select: { id: true, name: true, email: true } },
      stageChanges: { where: { to: { in: ["INTERVIEW", "OFFER"] } }, select: { to: true }, take: 2 },
    },
  });
  const rank = (r: (typeof rows)[number]) => {
    const t = r.tier ?? r.proposedTier;
    const furthest = r.stageChanges.some((x) => x.to === "OFFER") ? 2 : r.stageChanges.length ? 1 : 0;
    return (t === "A" ? 10 : t === "B" ? 5 : 0) + furthest * 3;
  };
  const best = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const had = best.get(r.candidate.id);
    if (!had || rank(r) > rank(had)) best.set(r.candidate.id, r);
  }
  const people = [...best.values()].sort((a, b) => rank(b) - rank(a) || b.createdAt.getTime() - a.createdAt.getTime());
  const limit = Math.min(Math.max(1, opts.limit ?? 25), 100);
  return {
    job: { id: job.id, title: job.title },
    total: people.length,
    people: people.slice(0, limit).map((r) => ({
      name: r.candidate.name,
      email: r.candidate.email,
      /** Their strongest past application, for get_application. */
      applicationId: r.id,
      appliedFor: r.job.title,
      appliedAt: r.createdAt,
      tier: r.tier ?? r.proposedTier,
      tierDecided: r.tier !== null,
      reached: r.stageChanges.some((x) => x.to === "OFFER") ? "OFFER" : r.stageChanges.length ? "INTERVIEW" : r.stage,
      /** yes: they ticked the box to be considered for later roles. not asked: added by hand, imported, or before the box; ask before reaching out. */
      consent: r.poolConsent ? "yes" : "not asked",
    })),
  };
}

/** Bring someone from the talent pool into a job: the person behind one of their past applications. */
export async function addFromPool(userId: string, jobId: string, pastApplicationId: string, writtenBy: "app" | "mcp" = "app") {
  const past = await db.application.findFirst({
    where: { id: pastApplicationId, userId, archivedAt: null },
    select: { candidate: { select: { name: true, email: true } }, job: { select: { title: true } } },
  });
  if (!past) notFound("application");
  return addApplicant(userId, { jobId, name: past.candidate.name, email: past.candidate.email, source: "talent pool", note: `From the talent pool: applied for ${past.job.title} before.`, writtenBy });
}

