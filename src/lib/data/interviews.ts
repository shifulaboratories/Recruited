import type { InterviewStatus, OfferStatus, Prisma, Recommendation } from "@prisma/client";
import { db } from "@/lib/db";
import { notFound, UserError } from "@/lib/data/errors";
import { requireApplication } from "@/lib/data/applications";
import { secret } from "@/lib/ids";
import { interviewIcs } from "@/lib/ics";
import { jobScope } from "@/lib/team";
import { kitFor, readKits } from "@/lib/kits";
import { offerBandWarning } from "@/lib/pay";
import { gate, SYSTEM_ACTOR, type Actor } from "@/lib/data/approvals";
import {
  INTERVIEW_FORMATS,
  OFFER_STATUSES,
  PAY_PERIODS,
  RatingsSchema,
  RECOMMENDATIONS,
  formatOfferPay,
  canSeeVerdict,
  offerChanges,
  panelState,
  panelView,
  ratingGrid,
  readRatings,
} from "@/lib/scorecards";

/**
 * Interviews, scorecards and offers. All three hang off an application, which
 * carries archivedAt, so every read here either starts from requireApplication
 * or spells the archived filter by hand. userId first everywhere.
 *
 * Nothing here moves an applicant's stage: scheduling an interview or writing
 * an offer is a record, and the person moves the stage when they mean to.
 */

const LIVE = { archivedAt: null, job: { archivedAt: null } } as const;

function when(value: string | null | undefined, what: string): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new UserError(`${what} isn't a date. Use ISO 8601, e.g. 2026-11-20T14:00:00+08:00.`);
  return d;
}

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], what: string): T | undefined {
  if (value === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(value)) throw new UserError(`${what} is one of ${allowed.join(", ")}.`);
  return value as T;
}

// ---------------------------------------------------------------------------
// Interviews
// ---------------------------------------------------------------------------

export type InterviewInput = {
  title?: string;
  format?: string;
  scheduledAt?: string | null;
  durationMin?: number | null;
  interviewers?: string;
  location?: string;
  status?: string;
  /** Teammates on the panel, by account id (list_team). Replaces the list when given. */
  memberIds?: string[];
};

/** Every id must be this workspace's owner or one of its teammates. */
async function panelIds(userId: string, ids: string[] | undefined) {
  if (ids === undefined) return {};
  const unique = Array.from(new Set(ids.map((x) => x.trim()).filter(Boolean)));
  const known = new Set([userId, ...(await db.membership.findMany({ where: { workspaceId: userId }, select: { userId: true } })).map((m) => m.userId)]);
  const stranger = unique.find((id) => !known.has(id));
  if (stranger) throw new UserError(`${stranger} isn't on this workspace's team. Ids come from list_team.`);
  return { memberIds: unique };
}

function interviewData(input: InterviewInput) {
  if (input.durationMin != null && (!Number.isInteger(input.durationMin) || input.durationMin < 5 || input.durationMin > 600))
    throw new UserError("duration is in minutes, between 5 and 600.");
  return {
    ...(input.title !== undefined ? { title: input.title.trim() } : {}),
    ...(input.format !== undefined ? { format: oneOf(input.format, INTERVIEW_FORMATS, "format") } : {}),
    ...(input.scheduledAt !== undefined ? { scheduledAt: when(input.scheduledAt, "scheduled_at") } : {}),
    ...(input.durationMin !== undefined ? { durationMin: input.durationMin } : {}),
    ...(input.interviewers !== undefined ? { interviewers: input.interviewers.trim() } : {}),
    ...(input.location !== undefined ? { location: input.location.trim() } : {}),
    ...(input.status !== undefined ? { status: oneOf(input.status, ["SCHEDULED", "DONE", "CANCELLED", "NO_SHOW"] as InterviewStatus[], "status") } : {}),
  };
}

/** Add the next round for an application. */
export async function addInterview(userId: string, applicationId: string, input: InterviewInput) {
  const a = await requireApplication(userId, applicationId);
  if (!input.title?.trim()) throw new UserError("Say what the interview is, e.g. 'screening call' or 'final with the founder'.");
  const last = await db.interview.findFirst({ where: { userId, applicationId: a.id }, orderBy: { round: "desc" }, select: { round: true } });
  const panel = await panelIds(userId, input.memberIds);
  return db.interview.create({
    data: { userId, applicationId: a.id, round: (last?.round ?? 0) + 1, title: input.title.trim(), ...interviewData(input), ...panel },
  });
}

async function requireInterview(userId: string, interviewId: string) {
  const i = await db.interview.findFirst({ where: { id: interviewId, userId, application: LIVE } });
  if (!i) notFound("interview");
  return i;
}

/** Change what was given; leave the rest. */
export async function updateInterview(userId: string, interviewId: string, input: InterviewInput) {
  const i = await requireInterview(userId, interviewId);
  if (input.title !== undefined && !input.title.trim()) throw new UserError("An interview needs a title.");
  const panel = await panelIds(userId, input.memberIds);
  return db.interview.update({ where: { id: i.id }, data: { ...interviewData(input), ...panel } });
}

/** One interview as a calendar file (PUBLISH: a file to add, not an invite to answer). */
function calendarFile(i: { id: string; title: string; scheduledAt: Date; durationMin: number | null; interviewers: string; location: string }, about: string) {
  return interviewIcs({
    uid: `${i.id}@recruited.tools`,
    start: i.scheduledAt,
    durationMin: i.durationMin ?? 0,
    title: `${i.title}: ${about}`,
    description: i.interviewers ? `With ${i.interviewers}` : "",
    location: i.location,
    method: "PUBLISH",
  });
}

/** For the team: an interview with a time, as a file their calendar takes. Null without a time. */
export async function interviewCalendar(userId: string, interviewId: string) {
  const i = await db.interview.findFirst({
    where: { id: interviewId, userId, status: "SCHEDULED", scheduledAt: { not: null }, application: LIVE },
    include: { application: { select: { candidate: { select: { name: true } }, job: { select: { title: true } } } } },
  });
  if (!i?.scheduledAt) return null;
  return calendarFile({ ...i, scheduledAt: i.scheduledAt }, `${i.application.candidate.name}, ${i.application.job.title}`);
}

/** For the applicant, by their booking token: the time they picked, as a file. Null until they've picked one. */
export async function bookingCalendar(token: string) {
  if (!token || token.length > 200) return null;
  const i = await db.interview.findFirst({
    where: { bookToken: token, status: "SCHEDULED", scheduledAt: { not: null }, application: LIVE },
    include: { application: { select: { job: { select: { title: true } }, user: { select: { companyName: true } } } } },
  });
  if (!i?.scheduledAt) return null;
  const a = i.application;
  return calendarFile({ ...i, scheduledAt: i.scheduledAt }, a.user.companyName ? `${a.job.title} at ${a.user.companyName}` : a.job.title);
}

export function bookingPath(token: string) {
  return `/book/${encodeURIComponent(token)}`;
}

/**
 * The times to offer, checked: at most twelve, each a real time still ahead,
 * earliest first without repeats. Exported so a caller that makes or changes
 * the interview first can check them before it writes anything.
 */
export function offerSlots(times: string[]) {
  if (times.length > 12) throw new UserError("Offer at most twelve times.");
  const now = Date.now();
  const parsed = times.map((t) => {
    const d = when(t, "offer_times");
    if (!d) throw new UserError("One of the offer_times is empty. Give each as ISO 8601, e.g. 2026-11-20T14:00:00+08:00.");
    return d.getTime();
  });
  const slots = Array.from(new Set(parsed))
    .sort((a, b) => a - b)
    .map((t) => new Date(t));
  if (slots.some((d) => d.getTime() < now)) throw new UserError("One of those times has already passed.");
  return slots;
}

/**
 * Offer the applicant times to pick from instead of fixing one: they open a
 * booking link (/book/<token>), see the times in their own time zone, and the
 * one they pick becomes scheduledAt. Offering again replaces the times and
 * clears any time already picked. Pass an empty list to withdraw the offer.
 */
export async function offerTimes(userId: string, interviewId: string, times: string[]) {
  const i = await requireInterview(userId, interviewId);
  if (!times.length) {
    return db.interview.update({ where: { id: i.id }, data: { slots: [], bookToken: null } });
  }
  const slots = offerSlots(times);
  return db.interview.update({
    where: { id: i.id },
    data: { slots, bookToken: i.bookToken ?? secret("bk"), scheduledAt: null, status: "SCHEDULED" },
  });
}

/**
 * The applicant didn't come. Marks the interview NO_SHOW and opens the next
 * round with the same title, format, length, panel and place, offering the
 * times given on a fresh booking link. Sends nothing: the person decides
 * whether and how to write to them (prep_message INTERVIEW_INVITE reads the
 * new round and its link).
 */
export async function rebookNoShow(userId: string, interviewId: string, times: string[]) {
  const i = await requireInterview(userId, interviewId);
  if (!times.length) throw new UserError("Give the times you're free, for them to pick from.");
  const next = await db.$transaction(async (tx) => {
    await tx.interview.update({ where: { id: i.id }, data: { status: "NO_SHOW" } });
    const last = await tx.interview.findFirst({ where: { userId, applicationId: i.applicationId }, orderBy: { round: "desc" }, select: { round: true } });
    return tx.interview.create({
      data: {
        userId,
        applicationId: i.applicationId,
        round: (last?.round ?? i.round) + 1,
        title: i.title,
        format: i.format,
        durationMin: i.durationMin,
        interviewers: i.interviewers,
        location: i.location,
        memberIds: i.memberIds,
      },
    });
  });
  try {
    return await offerTimes(userId, next.id, times);
  } catch (e) {
    // A time in the past: undo the new round so the person can try again, and keep the no-show.
    await db.interview.delete({ where: { id: next.id } });
    throw e;
  }
}

export async function deleteInterview(userId: string, interviewId: string) {
  const i = await requireInterview(userId, interviewId);
  await db.interview.delete({ where: { id: i.id } });
  return i;
}

/** Interviews in a window across every live job, earliest first, for "what's on this week". */
export async function listInterviews(
  userId: string,
  input: { from?: string; to?: string; jobId?: string; status?: string; jobIds?: string[]; memberId?: string; viewerId?: string },
) {
  const from = when(input.from, "from") ?? undefined;
  const to = when(input.to, "to") ?? undefined;
  const status = oneOf(input.status, ["SCHEDULED", "DONE", "CANCELLED", "NO_SHOW"] as InterviewStatus[], "status");
  const rows = await db.interview.findMany({
    where: {
      userId,
      application: { ...LIVE, ...jobScope(input.jobId, input.jobIds) },
      ...(input.memberId ? { memberIds: { has: input.memberId } } : {}),
      ...(status ? { status } : {}),
      ...(from || to ? { scheduledAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    },
    orderBy: [{ scheduledAt: "asc" }, { createdAt: "asc" }],
    take: 200,
    include: {
      application: { select: { id: true, stage: true, candidate: { select: { name: true } }, job: { select: { id: true, title: true } } } },
      scorecards: { select: { recommendation: true, memberId: true, interviewer: true } },
      links: { select: { interviewer: true, scorecardId: true } },
    },
  });
  return rows.map(({ application, scorecards, links, bookToken: _b, ...i }) => {
    const state = panelState(i.memberIds, scorecards, links.map((l) => ({ interviewer: l.interviewer, used: !!l.scorecardId })));
    const seen = scorecards.filter((c) => canSeeVerdict(state, c, input.viewerId));
    return {
      ...i,
      applicationId: application.id,
      candidate: application.candidate.name,
      job: application.job,
      stage: application.stage,
      panel: panelView(seen),
      /** Blind debrief: verdicts stay hidden until everyone on the panel has filed. */
      filed: { count: state.filed, of: state.expected, complete: state.complete, sealed: seen.length < scorecards.length },
    };
  });
}

// ---------------------------------------------------------------------------
// Scorecards
// ---------------------------------------------------------------------------

export async function addScorecard(
  userId: string,
  interviewId: string,
  input: { interviewer: string; recommendation: string; ratings?: unknown; summary?: string; writtenBy: "app" | "mcp" | "link"; memberId?: string },
) {
  const i = await requireInterview(userId, interviewId);
  // Counts toward the debrief only when the teammate is on this panel and hasn't filed already.
  const memberId = input.memberId && i.memberIds.includes(input.memberId) ? input.memberId : null;
  if (memberId && (await db.scorecard.findFirst({ where: { userId, interviewId: i.id, memberId }, select: { id: true } })))
    throw new UserError("You've already filed a scorecard for this interview.");
  const interviewer = input.interviewer.trim();
  if (!interviewer) throw new UserError("Say whose scorecard this is.");
  const recommendation = oneOf(input.recommendation, RECOMMENDATIONS, "recommendation") as Recommendation;
  const ratings = RatingsSchema.safeParse(input.ratings ?? []);
  if (!ratings.success) throw new UserError("ratings are a list of { criterion, score 1 to 4, note }.");
  const card = await db.scorecard.create({
    data: { userId, interviewId: i.id, interviewer, recommendation, ratings: ratings.data as Prisma.InputJsonValue, summary: (input.summary ?? "").trim(), writtenBy: input.writtenBy, memberId },
  });
  // A scorecard means the conversation happened.
  if (i.status === "SCHEDULED") await db.interview.update({ where: { id: i.id }, data: { status: "DONE" } });
  return card;
}

/** Where an interviewer fills in their scorecard without an account. */
export function scorecardPath(token: string) {
  return `/score/${encodeURIComponent(token)}`;
}

/**
 * A one-use link for one interviewer to fill in their own scorecard. Asking
 * again for the same interviewer on the same interview returns the same
 * unused link rather than minting a second.
 */
export async function scorecardLink(userId: string, interviewId: string, interviewer: string) {
  const i = await requireInterview(userId, interviewId);
  const name = interviewer.trim().slice(0, 120);
  if (!name) throw new UserError("Say whose scorecard the link is for.");
  const open = await db.scorecardLink.findFirst({ where: { userId, interviewId: i.id, interviewer: name, scorecardId: null } });
  const link = open ?? (await db.scorecardLink.create({ data: { userId, interviewId: i.id, interviewer: name, token: secret("sc") } }));
  return { interviewer: link.interviewer, path: scorecardPath(link.token) };
}

export async function deleteScorecard(userId: string, scorecardId: string) {
  const c = await db.scorecard.findFirst({ where: { id: scorecardId, userId, interview: { application: LIVE } }, include: { interview: { select: { applicationId: true } } } });
  if (!c) notFound("scorecard");
  await db.scorecard.delete({ where: { id: c.id } });
  return c;
}

// ---------------------------------------------------------------------------
// Offers
// ---------------------------------------------------------------------------

export type OfferInput = {
  title?: string;
  payAmount?: number | null;
  payCurrency?: string;
  payPeriod?: string;
  startDate?: string | null;
  hours?: string;
  terms?: string;
  respondBy?: string | null;
  status?: string;
};

/**
 * Write a new version of the offer. Terms not given carry over from the
 * version before, so "raise it to 45k" is one field. The first version takes
 * its currency and period from the job's advertised pay.
 */
export async function recordOffer(userId: string, applicationId: string, input: OfferInput, actor: Actor = SYSTEM_ACTOR) {
  const a = await requireApplication(userId, applicationId);
  const job = await db.job.findFirst({ where: { id: a.jobId, userId }, select: { title: true, salaryCurrency: true, salaryPeriod: true, salaryMin: true, salaryMax: true } });
  const prev = await db.offer.findFirst({ where: { userId, applicationId: a.id }, orderBy: { version: "desc" } });
  if (input.payAmount != null && (!Number.isInteger(input.payAmount) || input.payAmount <= 0)) throw new UserError("pay is a whole positive number.");
  if (input.payCurrency !== undefined && !/^[A-Za-z]{3}$/.test(input.payCurrency.trim())) throw new UserError("pay_currency is a three-letter code, like USD, EUR or PHP.");
  if (respondByPassed(when(input.respondBy, "respond_by") ?? null)) throw new UserError("respond_by has already passed. Give a date still ahead, or leave it out.");
  const status = oneOf(input.status, OFFER_STATUSES, "status") as OfferStatus | undefined;
  const pick = <K extends keyof NonNullable<typeof prev>>(k: K, given: unknown, fallback: unknown) =>
    given !== undefined ? given : prev ? prev[k] : fallback;
  const data = {
    title: String(pick("title", input.title?.trim(), job?.title ?? "")),
    payAmount: pick("payAmount", input.payAmount, null) as number | null,
    payCurrency: String(pick("payCurrency", input.payCurrency?.trim().toUpperCase(), job?.salaryCurrency ?? "USD")),
    payPeriod: oneOf(String(pick("payPeriod", input.payPeriod, job?.salaryPeriod ?? "month")), PAY_PERIODS, "pay_period")!,
    startDate: pick("startDate", when(input.startDate, "start_date"), null) as Date | null,
    hours: String(pick("hours", input.hours?.trim(), "")),
    terms: String(pick("terms", input.terms?.trim(), "")),
    respondBy: pick("respondBy", when(input.respondBy, "respond_by"), null) as Date | null,
  };
  const changed = offerChanges(prev, data);
  if (prev && changed.length === 0) throw new UserError("Nothing changed from the last version. To change only its status, pass offer_id and status.");
  const asked = status ?? "DRAFT";
  const created = await db.offer.create({
    data: {
      userId,
      applicationId: a.id,
      version: (prev?.version ?? 0) + 1,
      ...data,
      // EXTENDED may wait for the owner (approvals.ts); it's set below once it may.
      status: asked === "EXTENDED" ? "DRAFT" : asked,
      statusAt: asked !== "DRAFT" && asked !== "EXTENDED" ? new Date() : null,
      token: secret("ofr"),
    },
  });
  const pendingApproval = asked === "EXTENDED" ? await gate(userId, actor, { kind: "OFFER", offerId: created.id }) : null;
  const offer = asked === "EXTENDED" && !pendingApproval ? await db.offer.update({ where: { id: created.id }, data: { status: "EXTENDED", statusAt: new Date() } }) : created;
  const warning = job ? offerBandWarning(offer, job) : null;
  return { ...offer, pay: formatOfferPay(offer), changedFromPrevious: changed, warnings: warning ? [warning] : [], pendingApproval };
}

/** A respond-by date counts through its whole day, wherever the applicant is. */
function respondByPassed(respondBy: Date | null) {
  return !!respondBy && respondBy.getTime() + 86400_000 < Date.now();
}

export async function setOfferStatus(userId: string, offerId: string, status: string, actor: Actor = SYSTEM_ACTOR) {
  const o = await db.offer.findFirst({ where: { id: offerId, userId, application: LIVE } });
  if (!o) notFound("offer");
  const s = oneOf(status, OFFER_STATUSES, "status") as OfferStatus;
  if (s === "EXTENDED" && o.status !== "EXTENDED" && respondByPassed(o.respondBy))
    throw new UserError("This version's respond-by date has passed, so the applicant would get an offer that's already expired. Record a new version with a later respond_by.");
  if (s === "EXTENDED" && o.status !== "EXTENDED") {
    const pendingApproval = await gate(userId, actor, { kind: "OFFER", offerId: o.id });
    if (pendingApproval) return { ...o, pendingApproval };
  }
  // The team setting it clears what the applicant pressed, so the page and the record agree.
  const updated = await db.offer.update({ where: { id: o.id }, data: { status: s, statusAt: s === "DRAFT" ? null : new Date(), answeredBy: "", acceptedName: "", token: o.token ?? secret("ofr") } });
  return { ...updated, pendingApproval: null };
}

/** The applicant's page for an offer version, made on first use for versions recorded before the page existed. */
export async function offerLink(userId: string, offerId: string) {
  const o = await db.offer.findFirst({ where: { id: offerId, userId }, select: { id: true, token: true } });
  if (!o) notFound("offer");
  const token = o.token ?? (await db.offer.update({ where: { id: o.id }, data: { token: secret("ofr") } })).token!;
  return offerPath(token);
}

export function offerPath(token: string) {
  return `/offer/${encodeURIComponent(token)}`;
}

// ---------------------------------------------------------------------------
// For one application
// ---------------------------------------------------------------------------

/**
 * Interviews and offers for one application, as the viewer may see them. On
 * an interview with a panel, verdicts stay sealed until everyone has filed
 * (blind debrief); each person sees their own card. With no viewer (a shared
 * page, the packet) only finished panels show.
 */
export async function interviewsAndOffers(userId: string, applicationId: string, viewerId?: string) {
  const a = await requireApplication(userId, applicationId);
  const [interviews, offers, job, team] = await Promise.all([
    db.interview.findMany({
      where: { userId, applicationId: a.id },
      orderBy: { round: "asc" },
      include: { scorecards: { orderBy: { createdAt: "asc" } }, links: { select: { interviewer: true, scorecardId: true } } },
    }),
    db.offer.findMany({ where: { userId, applicationId: a.id }, orderBy: { version: "asc" } }),
    db.job.findFirst({ where: { id: a.jobId, userId }, select: { kits: true, salaryMin: true, salaryMax: true, salaryCurrency: true, salaryPeriod: true } }),
    panelNames(userId),
  ]);
  const kits = readKits(job?.kits);
  const shown = interviews.map(({ scorecards, links, userId: _u, applicationId: _a, bookToken, ...i }) => {
    const state = panelState(i.memberIds, scorecards, links.map((l) => ({ interviewer: l.interviewer, used: !!l.scorecardId })), team);
    const visible = scorecards.filter((c) => canSeeVerdict(state, c, viewerId));
    return {
      ...i,
      /** The applicant's link to pick one of `slots`, while times are on offer. */
      bookingPath: bookToken && i.slots.length && !i.scheduledAt ? bookingPath(bookToken) : null,
      /** What to ask in this round and what to listen for, from the job's kits. */
      kit: kitFor(kits, i.round),
      /** Blind debrief: who has filed, and whether verdicts are still sealed. */
      debrief: { filed: state.filed, of: state.expected, complete: state.complete, waitingOn: state.waitingOn, sealed: scorecards.length - visible.length },
      scorecards: visible.map((c) => ({
        id: c.id,
        interviewer: c.interviewer,
        recommendation: c.recommendation,
        ratings: readRatings(c.ratings),
        summary: c.summary,
        writtenBy: c.writtenBy,
        mine: !!viewerId && c.memberId === viewerId,
        at: c.createdAt,
      })),
    };
  });
  return {
    interviews: shown,
    panel: panelView(shown.flatMap((i) => i.scorecards)),
    offers: offers.map(({ userId: _u, applicationId: _a, ...o }, i) => {
      const warning = job ? offerBandWarning(o, job) : null;
      return { ...o, pay: formatOfferPay(o), changedFromPrevious: offerChanges(i ? offers[i - 1] : null, o), warnings: warning ? [warning] : [] };
    }),
  };
}

/** Teammates' names by account id, for "waiting on Ana". */
async function panelNames(userId: string): Promise<Record<string, string>> {
  const [owner, members] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true } }),
    db.membership.findMany({ where: { workspaceId: userId }, select: { user: { select: { id: true, name: true, email: true } } } }),
  ]);
  const out: Record<string, string> = {};
  for (const u of [owner, ...members.map((m) => m.user)]) if (u) out[u.id] = u.name || u.email;
  return out;
}

/**
 * The debrief for one applicant: every interview's panel, and once everyone
 * has filed, the verdicts and ratings side by side. With a call (HIRE or
 * NO_HIRE) it records the team's decision and reason on the application,
 * which is refused while any panel is still filing. It moves nothing: the
 * stage and the offer stay the person's next step.
 */
export async function debrief(userId: string, applicationId: string, viewerId: string | undefined, call?: { call: string; reason: string; by: string }) {
  const io = await interviewsAndOffers(userId, applicationId, viewerId);
  const rounds = io.interviews.filter((i) => i.status !== "CANCELLED");
  const waiting = rounds.filter((i) => !i.debrief.complete);
  if (call) {
    const c = oneOf(call.call.toUpperCase(), ["HIRE", "NO_HIRE"] as const, "call");
    if (waiting.length) throw new UserError(`The panel hasn't all filed: still waiting on ${waiting.flatMap((i) => i.debrief.waitingOn).join(", ")}. Make the call once they have, or take someone off the panel with schedule_interview.`);
    if (!rounds.some((i) => i.scorecards.length)) throw new UserError("There are no scorecards to debrief yet.");
    if (!call.reason.trim()) throw new UserError("Give the reason for the call, in the team's words; it's kept with it.");
    await db.application.update({ where: { id: applicationId }, data: { debriefCall: c, debriefReason: call.reason.trim().slice(0, 4000), debriefBy: call.by, debriefAt: new Date() } });
  }
  const a = await db.application.findFirst({ where: { id: applicationId, userId }, select: { debriefCall: true, debriefReason: true, debriefBy: true, debriefAt: true } });
  return {
    ready: waiting.length === 0 && rounds.some((i) => i.scorecards.length > 0),
    waitingOn: waiting.map((i) => ({ round: i.round, title: i.title, filed: i.debrief.filed, of: i.debrief.of, waitingOn: i.debrief.waitingOn })),
    rounds: rounds.map((i) => ({
      interviewId: i.id,
      round: i.round,
      title: i.title,
      complete: i.debrief.complete,
      verdicts: i.scorecards.map((c) => ({ interviewer: c.interviewer, recommendation: c.recommendation, summary: c.summary })),
      ratings: ratingGrid(i.scorecards),
    })),
    panel: io.panel,
    call: a?.debriefCall ? { call: a.debriefCall, reason: a.debriefReason, by: a.debriefBy, at: a.debriefAt } : null,
  };
}
