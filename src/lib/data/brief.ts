import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { retentionDue } from "@/lib/data/privacy";
import { UserError } from "@/lib/data/errors";
import { readProbes } from "@/lib/probes";
import { hireHandoff } from "@/lib/data/handoff";
import { dueCheckIns } from "@/lib/data/checkins";
import { listApprovals } from "@/lib/data/approvals";

/**
 * The daily brief: everything that needs the person today, in one read.
 * Counts and short lists only; the assistant opens get_application for
 * detail. userId first; every query starts from a live application.
 */

const LIVE = { archivedAt: null, job: { archivedAt: null } } as const;
/** Live and still in play: someone turned down or hired has no pending interview to chase. */
const OPEN: Prisma.ApplicationWhereInput = { ...LIVE, stage: { notIn: ["REJECTED", "HIRED"] } };
const DAY = 24 * 60 * 60 * 1000;

export async function dailyBrief(userId: string, opts: { since?: string; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  let since = new Date(now.getTime() - DAY);
  if (opts.since) {
    since = new Date(opts.since);
    if (Number.isNaN(since.getTime())) throw new UserError("since isn't a date. Use ISO 8601, e.g. 2026-11-17T09:00:00+08:00.");
  }
  const soon = new Date(now.getTime() + 2 * DAY);
  const who = { candidate: { select: { name: true } }, job: { select: { id: true, title: true } } } as const;
  // Snoozed applicants (snooze_applicants) stay off the nudges until they wake. Booked interviews still show: they happen anyway.
  const awake: Prisma.ApplicationWhereInput = { OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }] };

  const arrivedCount = await db.application.count({ where: { userId, ...LIVE, createdAt: { gte: since } } });
  const [arrived, proposals, screening, upcoming, awaitingPick, needScorecard, drafts, references, offers, withProbes, replies, readyToScreen, withdrew, offerAnswers] = await Promise.all([
    db.application.findMany({
      where: { userId, ...LIVE, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      take: 25,
      select: { id: true, qualified: true, createdAt: true, ...who },
    }),
    db.application.findMany({
      where: { userId, ...LIVE, ...awake, tier: null, proposedTier: { not: null }, stage: { notIn: ["HIRED", "REJECTED"] } },
      orderBy: [{ jobId: "asc" }, { proposedRank: { sort: "asc", nulls: "last" } }],
      take: 25,
      select: { id: true, proposedTier: true, proposedRank: true, ...who },
    }),
    db.application.findMany({
      where: { userId, ...LIVE, ...awake, stage: "SCREEN", submissions: { none: { form: { kind: "SCREENING" } } } },
      take: 25,
      select: { id: true, ...who, messages: { where: { kind: "SCREENING_INVITE", status: "SENT" }, orderBy: { sentAt: "desc" }, take: 1, select: { sentAt: true } } },
    }),
    db.interview.findMany({
      where: { userId, application: OPEN, status: "SCHEDULED", scheduledAt: { gte: now, lte: soon } },
      orderBy: { scheduledAt: "asc" },
      select: { id: true, title: true, scheduledAt: true, location: true, application: { select: { id: true, ...who } } },
    }),
    db.interview.findMany({
      where: { userId, application: { ...OPEN, ...awake }, status: "SCHEDULED", scheduledAt: null, NOT: { slots: { isEmpty: true } } },
      select: { id: true, title: true, slots: true, application: { select: { id: true, ...who } } },
    }),
    db.interview.findMany({
      where: {
        userId,
        application: LIVE,
        scorecards: { none: {} },
        OR: [{ status: "DONE" }, { status: "SCHEDULED", scheduledAt: { lt: now } }],
      },
      take: 25,
      select: { id: true, title: true, scheduledAt: true, application: { select: { id: true, ...who } } },
    }),
    db.message.findMany({
      where: { userId, application: { ...LIVE, ...awake }, status: "DRAFT" },
      orderBy: { createdAt: "asc" },
      take: 50,
      select: { id: true, kind: true, subject: true, sendError: true, createdAt: true, application: { select: { id: true, ...who } } },
    }),
    db.reference.findMany({
      where: { userId, application: LIVE, submittedAt: { gte: since } },
      select: { id: true, name: true, submittedAt: true, application: { select: { id: true, ...who } } },
    }),
    db.offer.findMany({
      where: { userId, application: LIVE, status: "EXTENDED" },
      select: { id: true, version: true, respondBy: true, application: { select: { id: true, ...who } } },
    }),
    db.interview.findMany({
      where: { userId, application: OPEN, status: "SCHEDULED", scheduledAt: { gte: now, lte: soon } },
      select: { application: { select: { id: true, probes: true } } },
    }),
    db.message.findMany({
      where: { userId, application: LIVE, status: "RECEIVED", sentAt: { gte: since } },
      orderBy: { sentAt: "desc" },
      take: 25,
      select: { id: true, subject: true, sentAt: true, application: { select: { id: true, ...who } } },
    }),
    // Passed every knockout, the job has a screening form, and nobody has drafted the invite yet.
    db.application.findMany({
      where: { userId, ...LIVE, stage: "NEW", qualified: true, job: { archivedAt: null, forms: { some: { kind: "SCREENING" } } }, messages: { none: { kind: "SCREENING_INVITE" } } },
      orderBy: { createdAt: "asc" },
      take: 25,
      select: { id: true, ...who },
    }),
    db.application.findMany({ where: { userId, ...LIVE, withdrawnAt: { gte: since } }, take: 25, select: { id: true, withdrawnAt: true, ...who } }),
    db.offer.findMany({
      where: { userId, application: LIVE, answeredBy: "applicant", statusAt: { gte: since } },
      take: 25,
      select: { id: true, status: true, acceptedName: true, statusAt: true, application: { select: { id: true, ...who } } },
    }),
  ]);

  const app = (a: { id: string; candidate: { name: string }; job: { id: string; title: string } }) => ({ applicationId: a.id, candidate: a.candidate.name, job: a.job.title });
  const probesFor = new Map(withProbes.map((i) => [i.application.id, readProbes(i.application.probes).filter((p) => !p.asked).length]));

  // Hires from the last 30 days whose handoff isn't finished: the offer, a start date, a welcome, the job closed, the others told.
  const recentHires = await db.application.findMany({
    where: { userId, ...LIVE, stage: "HIRED", stageChanges: { some: { to: "HIRED", at: { gte: new Date(now.getTime() - 30 * 86_400_000) } } } },
    take: 10,
    select: { id: true, ...who },
  });
  const handoffs = (await Promise.all(recentHires.map(async (a) => ({ a, h: await hireHandoff(userId, a.id) })))).filter(({ h }) => h && h.done < h.of);

  const [checkIns, approvals] = await Promise.all([dueCheckIns(userId, { now }), listApprovals(userId, { status: "PENDING", take: 25 })]);

  const brief = {
    now,
    since,
    /** Waiting for the owner's sign-off (decide_approval). Only the owner can answer them. */
    approvalsWaiting: { count: approvals.length, items: approvals.map((a) => ({ approvalId: a.id, kind: a.kind, requestedBy: a.requestedBy, about: a.about })) },
    /** Hires whose 30, 60 or 90-day check-in is due and not recorded (record_check_in). */
    checkInsDue: { count: checkIns.length, items: checkIns.slice(0, 25).map((c) => ({ applicationId: c.applicationId, name: c.name, job: c.job, day: c.day, dueAt: c.dueAt })) },
    /** Recent hires with handoff steps left; each item names the next one. */
    handoffsOpen: { count: handoffs.length, items: handoffs.map(({ a, h }) => ({ ...app(a), done: h!.done, of: h!.of, next: h!.items.find((i) => !i.done)!.label })) },
    repliesFromApplicants: { count: replies.length, items: replies.map((m) => ({ messageId: m.id, subject: m.subject, at: m.sentAt, ...app(m.application) })) },
    /** Suggestions only: draft the screening invite (prep_message SCREENING_INVITE) when the person says so. */
    readyForScreening: { count: readyToScreen.length, items: readyToScreen.map(app) },
    /** Answers given on the applicant's offer page. Accepted doesn't move them to HIRED; that's the person's step. */
    offersAnswered: { count: offerAnswers.length, items: offerAnswers.map((o) => ({ offerId: o.id, answer: o.status, acceptedName: o.acceptedName || undefined, at: o.statusAt, ...app(o.application) })) },
    withdrew: { count: withdrew.length, items: withdrew.map((a) => ({ ...app(a), at: a.withdrawnAt })) },
    newApplicants: { count: arrivedCount, items: arrived.map((a) => ({ ...app(a), qualified: a.qualified, at: a.createdAt })) },
    proposalsToDecide: { count: proposals.length, items: proposals.map((a) => ({ ...app(a), proposedTier: a.proposedTier, rank: a.proposedRank })) },
    screeningNotAnswered: { count: screening.length, items: screening.map((a) => ({ ...app(a), inviteSentAt: a.messages[0]?.sentAt ?? null })) },
    interviewsNext48h: {
      count: upcoming.length,
      items: upcoming.map((i) => ({ interviewId: i.id, title: i.title, at: i.scheduledAt, location: i.location, ...app(i.application), openProbes: probesFor.get(i.application.id) ?? 0 })),
    },
    waitingForApplicantToPickATime: { count: awaitingPick.length, items: awaitingPick.map((i) => ({ interviewId: i.id, title: i.title, slots: i.slots.length, ...app(i.application) })) },
    scorecardsMissing: { count: needScorecard.length, items: needScorecard.map((i) => ({ interviewId: i.id, title: i.title, at: i.scheduledAt, ...app(i.application) })) },
    unsentDrafts: { count: drafts.length, items: drafts.map((m) => ({ messageId: m.id, kind: m.kind, subject: m.subject, ...(m.sendError ? { didntSend: m.sendError } : {}), ...app(m.application) })) },
    referencesAnswered: { count: references.length, items: references.map((r) => ({ referee: r.name, at: r.submittedAt, ...app(r.application) })) },
    offersOut: { count: offers.length, items: offers.map((o) => ({ offerId: o.id, version: o.version, respondBy: o.respondBy, ...app(o.application) })) },
  };
  const quiet = [brief.approvalsWaiting, brief.checkInsDue, brief.handoffsOpen, brief.offersAnswered, brief.readyForScreening, brief.withdrew, brief.repliesFromApplicants, brief.newApplicants, brief.proposalsToDecide, brief.screeningNotAnswered, brief.interviewsNext48h, brief.waitingForApplicantToPickATime, brief.scorecardsMissing, brief.unsentDrafts, brief.referencesAnswered, brief.offersOut].every((x) => x.count === 0);
  const [retention, snoozed] = await Promise.all([retentionDue(userId, 30), db.application.count({ where: { userId, ...LIVE, snoozedUntil: { gt: now } } })]);
  return {
    ...brief,
    /** Applications the retention period deletes in the next 30 days. Shown only when there are some. */
    ...(retention.dueSoon ? { deletedWithin30Days: { count: retention.dueSoon, retentionMonths: retention.months } } : {}),
    /** Applicants kept off this brief by a snooze until a later time. */
    snoozed: snoozed,
    nothingNeedsYou: quiet,
  };
}
