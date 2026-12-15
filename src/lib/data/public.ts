import { db } from "@/lib/db";
import { referrerFor } from "@/lib/data/team";
import { UserError } from "@/lib/data/errors";
import { screeningPath, stageChanges, upsertCandidate } from "@/lib/data/applications";
import { failedKnockouts, FILE_TYPES, formPoints, normalizeAnswer, readQuestions, validateAnswer, WRITTEN_TYPES, type FormQuestion } from "@/lib/forms";
import { countSent } from "@/lib/data/funnel";
import { classifyOrigin, readTelemetry, styleSignals } from "@/lib/provenance";
import { secret } from "@/lib/ids";
import { publicStatusOf, statusPath } from "@/lib/applicant-status";
import { privacyNoticeIn } from "@/lib/privacy";
import { asLang } from "@/lib/apply-i18n";
import { cleanSurvey } from "@/lib/demographics";
import { addScorecard, bookingCalendar } from "@/lib/data/interviews";
import { notify, notifyMoves } from "@/lib/data/notify";
import { checkReferenceAnswers, REFERENCE_QUESTIONS } from "@/lib/references";
import { formatOfferPay, panelState } from "@/lib/scorecards";
import { kitFor, readKits } from "@/lib/kits";
import { accepts, acceptLabel, cleanFilename, isVideo, MAX_FILE_BYTES, MAX_TOTAL_BYTES, MAX_VIDEO_BYTES, sniffMime } from "@/lib/files";

/**
 * The unauthenticated paths into a workspace: the apply page
 * (/apply/<listing slug>), a screening form (/f/<form slug>?t=<token>), a
 * reference check (/ref/<token>), a booking page (/book/<token>), a shared
 * applicant (/s/<slug>), an applicant's own status page (/status/<token>) and
 * an interviewer's scorecard link (/score/<token>).
 *
 * Neither takes a userId, because the person on the other end has no account.
 * The owner is resolved from the row the unguessable slug names, never from
 * anything the browser sends, and these functions return only what the page
 * shows: the job's public description and the questions. Nothing here reads
 * another applicant, a note or an answer. Treat additions with that care.
 */

export type PublicPayload = {
  name?: string;
  email?: string;
  answers: Record<string, string>;
  telemetry: Record<string, unknown>;
  recorded: boolean;
  durationMs: number;
  /** Files for "file" questions, by question id. */
  files?: Record<string, { filename: string; bytes: Uint8Array }>;
  /** An id the page made once, sent with every try of the same send. A repeat finds the first post. */
  requestId?: string;
  /** The applicant's time zone, from their browser (already checked). */
  timeZone?: string;
  /** A teammate's referral code from the apply link's ?ref=, if it had one. */
  ref?: string;
  /** The apply form's talent-pool box. Undefined when the form didn't ask. */
  poolConsent?: boolean;
};

/** A unique-constraint failure on requestId: a second tap of the same send got there at the same moment. */
const isRepeat = (e: unknown) =>
  !!e && typeof e === "object" && (e as { code?: string }).code === "P2002" && JSON.stringify((e as { meta?: unknown }).meta ?? "").includes("requestId");

export async function publicListing(listingSlug: string) {
  const l = await db.listing.findUnique({
    where: { slug: listingSlug },
    include: {
      job: { include: { forms: { where: { kind: "APPLICATION" } } } },
      user: { select: { companyName: true, publicTheme: true, companyAbout: true, companyWebsite: true, retentionMonths: true, privacyEmail: true, mailbox: { select: { receiptOn: true, fromEmail: true } } } },
    },
  });
  if (!l || l.job.archivedAt) return null;
  const open = (l.status === "LIVE" || l.status === "DRAFT") && l.job.status !== "CLOSED";
  const form = l.job.forms[0];
  return {
    open,
    preview: l.status === "DRAFT",
    /** Only a LIVE careers listing is meant for search engines; every other apply link is unlisted. */
    indexable: open && l.board === "careers" && l.status === "LIVE",
    postedAt: l.postedAt ?? l.createdAt,
    company: l.user.companyName,
    /** How the page looks: dark, light, or system. */
    theme: l.user.publicTheme,
    companyAbout: l.user.companyAbout,
    companyWebsite: l.user.companyWebsite,
    /** Whether a receipt is emailed after applying, so the thank-you page doesn't say otherwise. */
    emailsReceipt: !!l.user.mailbox?.receiptOn,
    /** Who gets the application, how long it's kept, where to write. The rule it states is the one privacy.ts enforces. */
    privacyNotice: privacyNoticeIn(l.language, {
      company: l.user.companyName,
      retentionMonths: l.user.retentionMonths,
      contactEmail: l.user.privacyEmail || l.user.mailbox?.fromEmail || "",
    }),
    /** The language of the page's own wording (en, es, fil). The listing and questions are shown as written. */
    language: asLang(l.language),
    afterApply: l.job.afterApply,
    board: l.board,
    title: l.title,
    body: l.body,
    job: {
      title: l.job.title,
      location: l.job.location,
      workplace: l.job.workplace,
      employmentType: l.job.employmentType,
      team: l.job.team,
      salaryMin: l.job.salaryMin,
      salaryMax: l.job.salaryMax,
      salaryCurrency: l.job.salaryCurrency,
      salaryPeriod: l.job.salaryPeriod,
    },
    questions: form ? readQuestions(form.questions) : [],
  };
}

export function careersPath(careersSlug: string) {
  return `/careers/${careersSlug}`;
}

/**
 * A company's careers page: every open, unarchived job that has a LIVE
 * listing on the careers board, linked to that listing's apply page. Public,
 * by the slug the owner chose. It shows the company's own lines and the jobs'
 * public facts, nothing else.
 */
export async function publicCareers(careersSlug: string) {
  const u = await db.user.findUnique({
    where: { careersSlug },
    select: { id: true, companyName: true, publicTheme: true, companyAbout: true, companyWebsite: true },
  });
  if (!u) return null;
  const jobs = await db.job.findMany({
    where: { userId: u.id, archivedAt: null, status: "OPEN", listings: { some: { board: "careers", status: "LIVE" } } },
    orderBy: { createdAt: "desc" },
    include: { listings: { where: { board: "careers", status: "LIVE" }, orderBy: { variant: "asc" }, take: 1, select: { slug: true, title: true } } },
  });
  return {
    company: u.companyName,
    /** How the page looks: dark, light, or system. */
    theme: u.publicTheme,
    companyAbout: u.companyAbout,
    companyWebsite: u.companyWebsite,
    jobs: jobs.map((j) => ({
      title: j.listings[0]!.title,
      team: j.team,
      location: j.location,
      workplace: j.workplace,
      employmentType: j.employmentType,
      salaryMin: j.salaryMin,
      salaryMax: j.salaryMax,
      salaryCurrency: j.salaryCurrency,
      salaryPeriod: j.salaryPeriod,
      applyPath: `/apply/${j.listings[0]!.slug}`,
    })),
  };
}

/**
 * The careers page as a job feed, for boards that read one (Indeed's XML
 * format, which most aggregators also take). The same jobs and facts as the
 * page, plus each careers listing's text. Public, like the page.
 */
export async function careersFeed(careersSlug: string) {
  const u = await db.user.findUnique({ where: { careersSlug }, select: { id: true, companyName: true, companyWebsite: true } });
  if (!u) return null;
  const jobs = await db.job.findMany({
    where: { userId: u.id, archivedAt: null, status: "OPEN", listings: { some: { board: "careers", status: "LIVE" } } },
    orderBy: { createdAt: "desc" },
    include: { listings: { where: { board: "careers", status: "LIVE" }, orderBy: { variant: "asc" }, take: 1, select: { id: true, slug: true, title: true, body: true, updatedAt: true } } },
  });
  return {
    company: u.companyName,
    companyWebsite: u.companyWebsite,
    jobs: jobs.map((j) => ({
      id: j.listings[0]!.id,
      title: j.listings[0]!.title,
      body: j.listings[0]!.body,
      date: j.listings[0]!.updatedAt,
      location: j.location,
      workplace: j.workplace,
      employmentType: j.employmentType,
      salaryMin: j.salaryMin,
      salaryMax: j.salaryMax,
      salaryCurrency: j.salaryCurrency,
      salaryPeriod: j.salaryPeriod,
      applyPath: `/apply/${j.listings[0]!.slug}`,
    })),
  };
}

function buildAnswers(questions: FormQuestion[], p: PublicPayload) {
  const errors: Record<string, string> = {};
  const files: Record<string, { filename: string; mimeType: string; size: number; data: Uint8Array<ArrayBuffer> }> = {};
  let total = 0;
  for (const q of questions) {
    if (!FILE_TYPES.includes(q.type)) continue;
    const f = p.files?.[q.id];
    if (!f || !f.bytes.length) continue;
    const mime = sniffMime(f.bytes);
    const video = q.type === "video";
    if (f.bytes.length > (video ? MAX_VIDEO_BYTES : MAX_FILE_BYTES))
      errors[q.id] = video ? "That video is over 40 MB. Record a shorter one." : "That file is over 10 MB. Try a smaller one or a screenshot.";
    else if (!mime || (video ? !isVideo(mime) : !accepts(q.accept, mime))) errors[q.id] = video ? "Record a video here, or attach a WebM or MP4." : `Attach ${acceptLabel(q.accept)}.`;
    else {
      total += f.bytes.length;
      files[q.id] = { filename: cleanFilename(f.filename), mimeType: mime, size: f.bytes.length, data: new Uint8Array(f.bytes) };
    }
  }
  if (total > MAX_TOTAL_BYTES) errors._form = "Together the files are over 60 MB. Attach smaller ones.";
  // A file question's answer is the attached file's name.
  const answers = { ...p.answers };
  for (const q of questions) if (FILE_TYPES.includes(q.type)) answers[q.id] = files[q.id]?.filename ?? "";
  for (const q of questions) if (typeof answers[q.id] === "string") answers[q.id] = normalizeAnswer(q, answers[q.id]);
  for (const q of questions) {
    if (errors[q.id]) continue;
    const e = validateAnswer(q, answers[q.id] ?? "");
    if (e) errors[q.id] = q.type === "video" && e === "This one is required." ? "Record a short video to answer this one." : q.type === "file" && e === "This one is required." ? `Attach ${acceptLabel(q.accept)}.` : e;
  }
  const rows = questions.map((q) => {
    const value = (answers[q.id] ?? "").trim();
    const written = WRITTEN_TYPES.includes(q.type);
    const t = readTelemetry(p.telemetry?.[q.id]);
    const o = written ? classifyOrigin(t, value, p.recorded) : null;
    const style = written ? styleSignals(value) : { score: 0, signals: [] };
    return {
      questionId: q.id,
      label: q.label,
      value,
      origin: o?.origin ?? ("UNKNOWN" as const),
      pastedShare: o?.pastedShare ?? 0,
      telemetry: written ? { ...t, typingCps: o!.typingCps, flags: o!.flags, summary: o!.summary } : {},
      styleScore: style.score,
      styleSignals: style.signals,
      file: files[q.id],
    };
  });
  const answersById = Object.fromEntries(rows.map((r) => [r.questionId, r.value]));
  const points = formPoints(questions, answersById);
  return { errors, rows, failed: failedKnockouts(questions, answersById), points: points ? { points: points.points, pointsMax: points.max } : {} };
}

function answerCreate(r: ReturnType<typeof buildAnswers>["rows"][number], userId: string) {
  const { file, ...answer } = r;
  return { ...answer, userId, ...(file ? { uploads: { create: { ...file, userId } } } : {}) };
}

export class FormErrors extends UserError {
  constructor(public fields: Record<string, string>) {
    super("Some answers need another look.");
  }
}

export async function submitApplication(listingSlug: string, p: PublicPayload) {
  const r = await saveApplication(listingSlug, p);
  const formId = "formId" in r ? (r.formId as string | undefined) : undefined;
  if (!r.repeat && formId) await countSent(r.userId, formId);
  // Tell the workspace's hooks after the application is saved; a repeat of a send that landed is not news.
  if (!r.repeat) notify(r.userId, { event: "applied", applicationIds: [r.applicationId] });
  return r;
}

async function saveApplication(listingSlug: string, p: PublicPayload) {
  const l = await db.listing.findUnique({
    where: { slug: listingSlug },
    include: { job: { include: { forms: { where: { kind: "APPLICATION" } } } } },
  });
  if (!l || l.job.archivedAt) throw new UserError("This listing doesn't exist.");
  if (!((l.status === "LIVE" || l.status === "DRAFT") && l.job.status !== "CLOSED")) throw new UserError("This listing has closed.");
  const userId = l.userId;
  const form = l.job.forms[0] ?? null;
  const questions = form ? readQuestions(form.questions) : [];

  const fieldErrors: Record<string, string> = {};
  if (!p.name?.trim()) fieldErrors.name = "Your name is required.";
  if (!p.email?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim())) fieldErrors.email = "Enter an email address we can reach you at.";
  const built = buildAnswers(questions, p);
  Object.assign(fieldErrors, built.errors);
  if (Object.keys(fieldErrors).length) throw new FormErrors(fieldErrors);

  // The same send again (a double tap, a retry after a lost response): the first post stands.
  const first = async () => {
    if (!p.requestId) return null;
    const a = await db.application.findUnique({ where: { requestId: p.requestId }, select: { id: true, jobId: true } });
    return a && a.jobId === l.jobId ? { applicationId: a.id, userId, repeat: true } : null;
  };
  const prior = await first();
  if (prior) return prior;

  const candidate = await upsertCandidate(userId, { name: p.name!, email: p.email! });
  if (p.timeZone && p.timeZone !== candidate.timeZone) await db.candidate.update({ where: { id: candidate.id }, data: { timeZone: p.timeZone } });
  const existing = await db.application.findUnique({ where: { jobId_candidateId: { jobId: l.jobId, candidateId: candidate.id } } });
  if (existing && !existing.archivedAt) {
    // Another tap of this same send landed between the check above and here.
    if (p.requestId && existing.requestId === p.requestId) return { applicationId: existing.id, userId, repeat: true };
    throw new UserError("You've already applied for this role with that email address. We have your application.");
  }

  const hasKnockouts = questions.some((q) => q.knockout);
  const requestId = p.requestId ?? null;
  const referredById = await referrerFor(userId, p.ref);
  try {
    return await db.$transaction(async (tx) => {
      const app = existing
        ? await tx.application.update({ where: { id: existing.id }, data: { archivedAt: null, stage: "NEW", step: null, listingId: l.id, qualified: hasKnockouts ? built.failed.length === 0 : null, requestId, poolConsent: p.poolConsent ?? null, ...(referredById ? { referredById } : {}) } })
        : await tx.application.create({
            data: {
              userId,
              jobId: l.jobId,
              candidateId: candidate.id,
              listingId: l.id,
              source: l.board,
              referredById,
              screenToken: secret("scr"),
              qualified: hasKnockouts ? built.failed.length === 0 : null,
              requestId,
              poolConsent: p.poolConsent ?? null,
            },
          });
      if (form) {
        await tx.submission.create({
          data: {
            userId,
            formId: form.id,
            applicationId: app.id,
            candidateId: candidate.id,
            durationMs: Math.max(0, Math.min(Math.round(p.durationMs || 0), 1e9)),
            recorded: !!p.recorded,
            failed: built.failed,
            ...built.points,
            answers: { create: built.rows.map((r) => answerCreate(r, userId)) },
          },
        });
      }
      return { applicationId: app.id, userId, repeat: false, formId: form?.id };
    });
  } catch (e) {
    // Two tries of one send arriving together: the other one won, and it's the same application.
    const won = (e as { code?: string })?.code === "P2002" ? await first() : null;
    if (won) return won;
    // The same email sent from two pages at the same moment (two tabs, two devices): the
    // other one made the application, so this one has already applied. Found by the load test.
    if ((e as { code?: string })?.code === "P2002" && (await db.application.findUnique({ where: { jobId_candidateId: { jobId: l.jobId, candidateId: candidate.id } }, select: { archivedAt: true } }))?.archivedAt === null)
      throw new UserError("You've already applied for this role with that email address. We have your application.");
    throw e;
  }
}

/**
 * An applicant's own status page, by the personal token in their screening
 * links. It shows their application's public state (see applicant-status.ts),
 * the screening forms still waiting for them, and interview times waiting for
 * them to pick. Never a tier, a note, a score, an answer or how they compare.
 */
export async function publicApplicantStatus(token: string) {
  if (!token || token.length > 200) return null;
  const app = await db.application.findFirst({
    where: { screenToken: token, archivedAt: null, job: { archivedAt: null } },
    include: {
      candidate: { select: { name: true } },
      job: { select: { title: true, status: true, afterApply: true, forms: { where: { kind: "SCREENING" }, select: { id: true, name: true, slug: true } } } },
      user: { select: { companyName: true, publicTheme: true, companyWebsite: true } },
      submissions: { select: { formId: true } },
      messages: { where: { status: "SENT" }, select: { kind: true, sentAt: true } },
      interviews: { where: { status: "SCHEDULED", scheduledAt: null, bookToken: { not: null } }, select: { title: true, bookToken: true, slots: true } },
    },
  });
  if (!app) return null;
  const status = app.withdrawnAt ? "closed" : publicStatusOf({ stage: app.stage, jobStatus: app.job.status, rejectionSent: app.messages.some((m) => m.kind === "REJECTION") });
  const done = new Set(app.submissions.map((s) => s.formId));
  // A screening form appears only once the team has sent one: having a
  // screening form on the job isn't the same as asking this person to fill it.
  const invited = app.messages.some((m) => m.kind === "SCREENING_INVITE");
  const open = status !== "closed";
  return {
    company: app.user.companyName,
    /** How the page looks: dark, light, or system. */
    theme: app.user.publicTheme,
    companyWebsite: app.user.companyWebsite,
    jobTitle: app.job.title,
    firstName: app.candidate.name.trim().split(/\s+/)[0] || "",
    appliedAt: app.createdAt,
    status,
    withdrawnAt: app.withdrawnAt,
    /** They can withdraw while the application is open and they weren't hired. */
    canWithdraw: open && !app.withdrawnAt && app.stage !== "HIRED",
    afterApply: app.job.afterApply,
    forms: open && invited ? app.job.forms.filter((f) => !done.has(f.id)).map((f) => ({ name: f.name, path: screeningPath(app.screenToken, f.slug) })) : [],
    toBook: open ? app.interviews.filter((i) => i.slots.length).map((i) => ({ title: i.title, path: `/book/${encodeURIComponent(i.bookToken!)}` })) : [],
  };
}

/**
 * The applicant withdraws, from their own status page. Moves them to REJECTED
 * (so every list treats them as out), records when, and cancels interviews
 * still to come. Sends nothing to anyone; the team sees it on the applicant's
 * page, in the brief and in their webhooks. Saying it twice is fine.
 */
export async function withdrawApplication(token: string) {
  if (!token || token.length > 200) throw new UserError("This link isn't valid.");
  const app = await db.application.findFirst({ where: { screenToken: token, archivedAt: null, job: { archivedAt: null } }, select: { id: true, userId: true, stage: true, withdrawnAt: true } });
  if (!app) throw new UserError("This link isn't valid.");
  if (app.withdrawnAt) return { ok: true };
  if (app.stage === "HIRED") throw new UserError("You've been hired for this role, so there's nothing to withdraw here. Reply to the team's email instead.");
  const now = new Date();
  await db.$transaction([
    db.application.update({ where: { id: app.id }, data: { withdrawnAt: now, stage: "REJECTED", step: null } }),
    ...stageChanges(app.userId, [{ id: app.id, from: app.stage, to: "REJECTED" }]),
    db.interview.updateMany({ where: { applicationId: app.id, userId: app.userId, status: "SCHEDULED" }, data: { status: "CANCELLED", slots: [] } }),
  ]);
  notifyMoves(app.userId, [{ id: app.id, from: app.stage, to: "REJECTED" }]);
  return { ok: true };
}

/**
 * The voluntary demographics survey on the applicant's status page, when their
 * job offers it. Says only whether it's open and whether it's been answered;
 * never what was answered.
 */
export async function publicSurvey(token: string) {
  if (!token || token.length > 200) return null;
  const app = await db.application.findFirst({
    where: { screenToken: token, archivedAt: null, job: { archivedAt: null } },
    select: { job: { select: { demographicsSurvey: true } }, demographics: { select: { id: true } } },
  });
  if (!app || !app.job.demographicsSurvey) return null;
  return { answered: !!app.demographics };
}

/** Save the applicant's survey answers, once. Unknown values count as skipped. Nothing about it reaches their application. */
export async function answerSurvey(token: string, raw: Record<string, unknown>) {
  if (!token || token.length > 200) throw new UserError("This link isn't valid.");
  const app = await db.application.findFirst({
    where: { screenToken: token, archivedAt: null, job: { archivedAt: null } },
    select: { id: true, userId: true, jobId: true, job: { select: { demographicsSurvey: true } } },
  });
  if (!app || !app.job.demographicsSurvey) throw new UserError("This link isn't valid.");
  try {
    await db.demographicAnswer.create({ data: { userId: app.userId, applicationId: app.id, jobId: app.jobId, ...cleanSurvey(raw) } });
  } catch (e) {
    if ((e as { code?: string })?.code !== "P2002") throw e;
  }
  return { ok: true };
}

/** Where the survey is, for the thank-you screen right after applying: their status page. Null when the job doesn't offer it. */
export async function surveyLink(applicationId: string) {
  const a = await db.application.findUnique({ where: { id: applicationId }, select: { screenToken: true, job: { select: { demographicsSurvey: true } } } });
  return a?.job.demographicsSurvey ? `${statusPath(a.screenToken)}#survey` : null;
}

export async function publicScreening(formSlug: string, token: string) {
  const f = await db.form.findUnique({ where: { slug: formSlug }, include: { job: true, user: { select: { companyName: true, publicTheme: true, companyWebsite: true } } } });
  if (!f || f.kind !== "SCREENING" || f.job.archivedAt) return null;
  const app = await db.application.findFirst({
    // Someone who withdrew is done with this job: their screening links close with it.
    where: { screenToken: token, jobId: f.jobId, archivedAt: null, withdrawnAt: null },
    include: { candidate: { select: { name: true } }, submissions: { where: { formId: f.id }, select: { id: true } } },
  });
  if (!app) return null;
  return {
    company: f.user.companyName,
    /** How the page looks: dark, light, or system. */
    theme: f.user.publicTheme,
    jobTitle: f.job.title,
    formName: f.name,
    afterApply: f.job.afterApply,
    firstName: app.candidate.name.split(/\s+/)[0],
    done: app.submissions.length > 0,
    questions: readQuestions(f.questions),
  };
}

export async function submitScreening(formSlug: string, token: string, p: PublicPayload) {
  const f = await db.form.findUnique({ where: { slug: formSlug }, include: { job: true } });
  if (!f || f.kind !== "SCREENING" || f.job.archivedAt) throw new UserError("This form doesn't exist.");
  const app = await db.application.findFirst({ where: { screenToken: token, jobId: f.jobId, archivedAt: null, withdrawnAt: null } });
  if (!app) throw new UserError("This link isn't valid any more.");
  const done = await db.submission.findFirst({ where: { formId: f.id, applicationId: app.id }, select: { requestId: true } });
  // The same send again (a double tap, a retry after a lost response) is a success, not an error.
  if (done && p.requestId && done.requestId === p.requestId) return { ok: true, repeat: true };
  if (done) throw new UserError("You've already sent this form. Thank you.");
  const questions = readQuestions(f.questions);
  const built = buildAnswers(questions, p);
  if (Object.keys(built.errors).length) throw new FormErrors(built.errors);
  const hasKnockouts = questions.some((q) => q.knockout);
  try {
    await db.$transaction(async (tx) => {
      await tx.submission.create({
        data: {
          userId: f.userId,
          formId: f.id,
          applicationId: app.id,
          candidateId: app.candidateId,
          durationMs: Math.max(0, Math.min(Math.round(p.durationMs || 0), 1e9)),
          recorded: !!p.recorded,
          failed: built.failed,
          ...built.points,
          requestId: p.requestId ?? null,
          answers: { create: built.rows.map((r) => answerCreate(r, f.userId)) },
        },
      });
      if (hasKnockouts) {
        const qualified = built.failed.length === 0 && app.qualified !== false;
        await tx.application.update({ where: { id: app.id }, data: { qualified } });
      }
    });
  } catch (e) {
    if (isRepeat(e)) return { ok: true, repeat: true };
    throw e;
  }
  await countSent(f.userId, f.id);
  return { ok: true, repeat: false };
}

// ---------------------------------------------------------------------------
// Reference checks: /ref/<token>. The token names one Reference row; the page
// shows only the applicant's first name, the job and the company.
// ---------------------------------------------------------------------------

export async function publicReference(token: string) {
  const r = await db.reference.findUnique({
    where: { token },
    include: {
      application: { select: { archivedAt: true, candidate: { select: { name: true } }, job: { select: { title: true, archivedAt: true } } } },
      user: { select: { companyName: true, publicTheme: true } },
    },
  });
  if (!r || r.application.archivedAt || r.application.job.archivedAt) return null;
  return {
    referee: r.name.split(/\s+/)[0],
    candidate: r.application.candidate.name,
    job: r.application.job.title,
    company: r.user.companyName,
    /** How the page looks: dark, light, or system. */
    theme: r.user.publicTheme,
    done: !!r.submittedAt,
    questions: REFERENCE_QUESTIONS.map((q) => ({ id: q.id, label: q.label, required: q.id !== "growth" })),
  };
}

export async function submitReference(token: string, answers: Record<string, string>) {
  const r = await db.reference.findUnique({ where: { token }, include: { application: { select: { archivedAt: true, job: { select: { archivedAt: true } } } } } });
  // The same rule as the page: an archived applicant or job closes the link for posting too.
  if (!r || r.application.archivedAt || r.application.job.archivedAt) throw new UserError("This link isn't valid any more.");
  if (r.submittedAt) throw new UserError("You've already answered. Thank you.");
  const checked = checkReferenceAnswers(answers);
  if (Object.keys(checked.errors).length) throw new FormErrors(checked.errors);
  await db.reference.update({ where: { id: r.id }, data: { answers: checked.answers, submittedAt: new Date() } });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Self-booking: /book/<token>. The token names one Interview; the page shows
// the times on offer, what the conversation is and with whom.
// ---------------------------------------------------------------------------

export async function publicBooking(token: string) {
  const i = await db.interview.findUnique({
    where: { bookToken: token },
    include: {
      application: { select: { archivedAt: true, candidate: { select: { name: true } }, job: { select: { title: true, archivedAt: true } } } },
      user: { select: { companyName: true, publicTheme: true } },
    },
  });
  if (!i || i.application.archivedAt || i.application.job.archivedAt || i.status !== "SCHEDULED") return null;
  const now = Date.now();
  return {
    firstName: i.application.candidate.name.split(/\s+/)[0],
    job: i.application.job.title,
    company: i.user.companyName,
    /** How the page looks: dark, light, or system. */
    theme: i.user.publicTheme,
    title: i.title,
    format: i.format,
    durationMin: i.durationMin,
    interviewers: i.interviewers,
    booked: i.scheduledAt,
    slots: i.slots.filter((s) => s.getTime() > now).map((s) => s.toISOString()),
  };
}

/** The booked time as a calendar file, for /api/book/<token>. */
export const bookingIcs = bookingCalendar;

export async function bookSlot(token: string, slot: string, timeZone = "") {
  const i = await db.interview.findUnique({ where: { bookToken: token }, include: { application: { select: { archivedAt: true, candidateId: true, job: { select: { archivedAt: true } } } } } });
  if (!i || i.application.archivedAt || i.application.job.archivedAt || i.status !== "SCHEDULED") throw new UserError("This booking link isn't valid any more.");
  if (i.scheduledAt) throw new UserError("You've already picked a time. If you need to change it, reply to the email you got this link in.");
  const t = new Date(slot).getTime();
  const pick = i.slots.find((s) => s.getTime() === t);
  if (!pick) throw new UserError("That time isn't on offer any more. Pick another.");
  if (pick.getTime() < Date.now()) throw new UserError("That time has passed. Pick another.");
  // Clearing the slots in the same write means a second pick, even a racing one, finds none.
  const r = await db.interview.updateMany({ where: { id: i.id, scheduledAt: null }, data: { scheduledAt: pick, slots: [] } });
  if (!r.count) throw new UserError("You've already picked a time.");
  if (timeZone) await db.candidate.update({ where: { id: i.application.candidateId }, data: { timeZone } });
  notify(i.userId, { event: "booked", applicationIds: [i.applicationId] });
  return { scheduledAt: pick.toISOString(), userId: i.userId, interviewId: i.id };
}

// ---------------------------------------------------------------------------
// An interviewer's scorecard link: /score/<token>. Shows who and what they
// interviewed and the job's rubric, and nothing else: no answers, no tier,
// and no other interviewer's verdict, so each card is their own.
// ---------------------------------------------------------------------------

async function liveScorecardLink(token: string) {
  if (!token || token.length > 200) return null;
  return db.scorecardLink.findFirst({
    where: { token, interview: { status: { not: "CANCELLED" }, application: { archivedAt: null, job: { archivedAt: null } } } },
    include: {
      interview: {
        select: {
          title: true,
          round: true,
          scheduledAt: true,
          application: { select: { candidate: { select: { name: true } }, job: { select: { title: true, rubric: true, kits: true } }, user: { select: { companyName: true } } } },
        },
      },
    },
  });
}

export async function publicScorecard(token: string) {
  const l = await liveScorecardLink(token);
  if (!l) return null;
  const a = l.interview.application;
  return {
    interviewer: l.interviewer,
    applicant: a.candidate.name,
    job: a.job.title,
    company: a.user.companyName,
    interview: { title: l.interview.title, round: l.interview.round, scheduledAt: l.interview.scheduledAt },
    rubric: a.job.rubric,
    /** What to ask in this round and what to listen for, when the job has a kit for it. */
    kit: kitFor(readKits(a.job.kits), l.interview.round),
    done: !!l.scorecardId,
  };
}

export async function submitScorecard(token: string, input: { recommendation?: string; summary?: string; ratings?: unknown }) {
  const l = await liveScorecardLink(token);
  if (!l) throw new UserError("This link doesn't work any more.");
  if (l.scorecardId) throw new UserError("Your scorecard is already in. Thank you.");
  if (!input.summary?.trim()) throw new FormErrors({ summary: "Say what you saw: what they did well and where they fell short." });
  const card = await addScorecard(l.userId, l.interviewId, {
    interviewer: l.interviewer,
    recommendation: input.recommendation ?? "",
    ratings: input.ratings,
    summary: input.summary.slice(0, 5000),
    writtenBy: "link",
  });
  // Spending the link in the same write means a second post, even a racing one, finds it spent.
  const spent = await db.scorecardLink.updateMany({ where: { id: l.id, scorecardId: null }, data: { scorecardId: card.id } });
  if (!spent.count) {
    await db.scorecard.delete({ where: { id: card.id } });
    throw new UserError("Your scorecard is already in. Thank you.");
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// A shared applicant: /s/<slug>. Read-only, for someone without an account.
// No email, phone, notes, messages or files: the answers, how they arrived,
// the tier and the scorecards.
// ---------------------------------------------------------------------------

export async function publicShared(shareSlug: string) {
  const a = await db.application.findUnique({
    where: { shareSlug },
    include: {
      candidate: { select: { name: true, links: true } },
      job: { select: { title: true, archivedAt: true, rubric: true } },
      user: { select: { companyName: true } },
      listing: { select: { board: true } },
      submissions: {
        orderBy: { createdAt: "asc" },
        include: {
          form: { select: { name: true, kind: true } },
          answers: { select: { questionId: true, label: true, value: true, origin: true, pastedShare: true, telemetry: true, styleScore: true, _count: { select: { uploads: true } } } },
        },
      },
      interviews: {
        orderBy: { round: "asc" },
        include: { scorecards: { select: { interviewer: true, recommendation: true, summary: true, memberId: true } }, links: { select: { interviewer: true, scorecardId: true } } },
      },
    },
  });
  if (!a || a.archivedAt || a.job.archivedAt) return null;
  // Blind debrief: a panel still filing shows no verdicts here either.
  const settled = (i: (typeof a.interviews)[number]) => panelState(i.memberIds, i.scorecards, i.links.map((l) => ({ interviewer: l.interviewer, used: !!l.scorecardId }))).complete;
  return {
    name: a.candidate.name,
    links: a.candidate.links,
    job: a.job.title,
    company: a.user.companyName,
    stage: a.stage,
    tier: a.tier ?? a.proposedTier,
    tierIsProposal: !a.tier && !!a.proposedTier,
    tierReason: a.tier ? a.tierReason : a.proposedReason,
    qualified: a.qualified,
    source: a.listing?.board ?? a.source,
    appliedAt: a.createdAt,
    submissions: a.submissions.map((s) => ({
      form: s.form.name,
      at: s.createdAt,
      answers: s.answers.map((x) => ({
        question: x.label,
        // A file's answer is its filename, which can carry a name or a number: the link shows no files, so not that either.
        answer: x._count.uploads ? "A file, which this link doesn't show." : x.value,
        written: !!x.telemetry && typeof x.telemetry === "object" && Object.keys(x.telemetry as object).length > 0,
        origin: x.origin,
        pastedShare: x.pastedShare,
        summary: (x.telemetry as { summary?: string })?.summary ?? "",
        likelyAi: x.styleScore >= 0.5,
      })),
    })),
    interviews: a.interviews.map((i) => ({
      title: i.title,
      at: i.scheduledAt,
      status: i.status,
      scorecards: settled(i) ? i.scorecards.map(({ interviewer, recommendation, summary }) => ({ interviewer, recommendation, summary })) : [],
    })),
  };
}

// ---------------------------------------------------------------------------
// The offer page: /offer/<token>
// ---------------------------------------------------------------------------

/**
 * One offer version, for the applicant it was made for. Shows terms only once
 * the team marked it EXTENDED (a DRAFT is still being worked out), and only
 * the latest version can be answered: an older link says it was replaced.
 * Never shows notes, scorecards or anything else about the application.
 */
export async function publicOffer(token: string) {
  if (!token || token.length > 200) return null;
  const o = await db.offer.findUnique({
    where: { token },
    include: {
      application: {
        select: {
          archivedAt: true,
          job: { select: { archivedAt: true } },
          candidate: { select: { name: true } },
          user: { select: { companyName: true, publicTheme: true } },
          offers: { orderBy: { version: "desc" }, take: 1, select: { id: true } },
        },
      },
    },
  });
  if (!o || o.application.archivedAt || o.application.job.archivedAt) return null;
  const replaced = o.application.offers[0]?.id !== o.id;
  const visible = o.status !== "DRAFT";
  return {
    company: o.application.user.companyName,
    /** How the page looks: dark, light, or system. */
    theme: o.application.user.publicTheme,
    firstName: o.application.candidate.name.trim().split(/\s+/)[0] || "",
    state: replaced ? ("replaced" as const) : !visible ? ("not_ready" as const) : (o.status.toLowerCase() as "extended" | "accepted" | "declined" | "withdrawn"),
    terms:
      visible && !replaced
        ? { title: o.title, pay: formatOfferPay(o), startDate: o.startDate, hours: o.hours, terms: o.terms, respondBy: o.respondBy }
        : null,
    answeredAt: o.answeredBy === "applicant" ? o.statusAt : null,
    acceptedName: o.status === "ACCEPTED" ? o.acceptedName : "",
  };
}

/**
 * The applicant accepts (typing their full name) or declines the latest
 * extended version. It records their answer and tells nobody by email; the
 * team sees it on the applicant's page and in the brief. It doesn't move the
 * stage: hiring is the team's step. Answering twice keeps the first answer.
 */
export async function answerOffer(token: string, input: { accept: boolean; name?: string }) {
  if (!token || token.length > 200) throw new UserError("This link isn't valid.");
  const o = await db.offer.findUnique({ where: { token }, include: { application: { select: { id: true, archivedAt: true, job: { select: { archivedAt: true } }, candidate: { select: { name: true } }, offers: { orderBy: { version: "desc" }, take: 1, select: { id: true } } } } } });
  if (!o || o.application.archivedAt || o.application.job.archivedAt) throw new UserError("This link isn't valid.");
  if (o.application.offers[0]?.id !== o.id) throw new UserError("This offer was replaced by a newer one. Use the link in the most recent email.");
  if (o.status === "ACCEPTED" || o.status === "DECLINED") return { status: o.status };
  if (o.status !== "EXTENDED") throw new UserError("This offer can't be answered here. Reply to the team's email.");
  const name = (input.name ?? "").replaceAll("\u0000", "").trim().replace(/\s+/g, " ").slice(0, 200);
  if (input.accept && name.length < 2) throw new UserError("Type your full name to accept.");
  const status = input.accept ? "ACCEPTED" : "DECLINED";
  const won = await db.offer.updateMany({ where: { id: o.id, status: "EXTENDED" }, data: { status, statusAt: new Date(), answeredBy: "applicant", acceptedName: input.accept ? name : "" } });
  if (!won.count) return { status: (await db.offer.findUnique({ where: { id: o.id }, select: { status: true } }))!.status };
  return { status };
}
