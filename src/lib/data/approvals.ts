import { db } from "@/lib/db";
import { notFound, UserError } from "@/lib/data/errors";

/**
 * The owner's sign-off. When the owner turns approvals on (update_company
 * approvals, or Settings), a teammate can still write a job, an offer or a
 * hiring-plan line, but opening the job, extending the offer or adding the
 * line to the plan waits for the owner. Asking is a row here; the owner's
 * yes applies the change and keeps the reason, and a no keeps the reason too.
 *
 * The owner never waits on themselves, and nothing waits while approvals are
 * off. A job opened from an approved plan line doesn't ask again.
 *
 * userId first everywhere. The actor is who is asking, resolved by the caller
 * from the session or the connection, never from what a client sends.
 */

export type Actor = { personId: string; owner: boolean; name: string };

/** For internal calls (the sample workspace, a restore): nothing waits. */
export const SYSTEM_ACTOR: Actor = { personId: "", owner: true, name: "" };

export type ApprovalKind = "JOB" | "OFFER" | "PLAN";

export async function approvalsOn(userId: string) {
  return (await db.user.findUnique({ where: { id: userId }, select: { approvals: true } }))?.approvals ?? false;
}

/** Owner only: turn sign-off on or off. Turning it off leaves pending requests for the owner to answer. */
export async function setApprovals(userId: string, on: boolean) {
  await db.user.update({ where: { id: userId }, data: { approvals: on } });
  return { approvals: on };
}

type Target = { kind: "JOB"; jobId: string } | { kind: "OFFER"; offerId: string } | { kind: "PLAN"; planLineId: string };

function targetWhere(t: Target) {
  return t.kind === "JOB" ? { jobId: t.jobId } : t.kind === "OFFER" ? { offerId: t.offerId } : { planLineId: t.planLineId };
}

/**
 * Whether this actor may go ahead now. Null means yes. Otherwise the pending
 * request, made once: asking twice for the same thing returns the same row.
 * A request the owner declined is asked again only by asking again.
 */
export async function gate(userId: string, actor: Actor, target: Target) {
  if (actor.owner || !(await approvalsOn(userId))) return null;
  const where = { userId, kind: target.kind, ...targetWhere(target) };
  if (await db.approval.findFirst({ where: { ...where, status: "APPROVED" }, select: { id: true } })) return null;
  if (target.kind === "JOB") {
    const job = await db.job.findFirst({ where: { id: target.jobId, userId }, select: { planLine: { select: { approvedAt: true, status: true } } } });
    if (job?.planLine?.approvedAt && job.planLine.status !== "DROPPED") return null;
  }
  const open = await db.approval.findFirst({ where: { ...where, status: "PENDING" } });
  if (open) return open;
  return db.approval.create({ data: { ...where, requestedById: actor.personId, requestedBy: actor.name } });
}

/** What the owner has to answer, oldest first, with what each is about. */
export async function listApprovals(userId: string, opts: { status?: "PENDING" | "APPROVED" | "DECLINED"; take?: number } = {}) {
  const rows = await db.approval.findMany({
    where: { userId, ...(opts.status ? { status: opts.status } : {}) },
    orderBy: { createdAt: opts.status === "PENDING" ? "asc" : "desc" },
    take: Math.min(opts.take ?? 50, 200),
    include: {
      job: { select: { id: true, title: true, status: true, archivedAt: true, salaryMin: true, salaryMax: true, salaryCurrency: true, salaryPeriod: true } },
      offer: {
        select: {
          id: true,
          version: true,
          title: true,
          payAmount: true,
          payCurrency: true,
          payPeriod: true,
          startDate: true,
          status: true,
          application: { select: { id: true, archivedAt: true, candidate: { select: { name: true } }, job: { select: { title: true, archivedAt: true } } } },
        },
      },
      planLine: { select: { id: true, title: true, quarter: true, budget: true, currency: true, period: true, headcount: true } },
    },
  });
  // A request about something archived since is moot; leave it out rather than show it.
  return rows
    .filter((r) => !(r.job?.archivedAt || r.offer?.application.archivedAt || r.offer?.application.job.archivedAt))
    .map((r) => ({
      id: r.id,
      kind: r.kind,
      status: r.status,
      requestedBy: r.requestedBy,
      requestedAt: r.createdAt,
      decidedBy: r.decidedBy,
      decidedAt: r.decidedAt,
      reason: r.reason,
      about:
        r.kind === "JOB" && r.job
          ? { jobId: r.job.id, title: r.job.title, status: r.job.status }
          : r.kind === "OFFER" && r.offer
            ? {
                offerId: r.offer.id,
                applicationId: r.offer.application.id,
                applicant: r.offer.application.candidate.name,
                job: r.offer.application.job.title,
                version: r.offer.version,
                pay: r.offer.payAmount == null ? "" : `${r.offer.payCurrency} ${r.offer.payAmount.toLocaleString("en-US")} per ${r.offer.payPeriod}`,
                status: r.offer.status,
              }
            : r.planLine
              ? { planLineId: r.planLine.id, title: r.planLine.title, quarter: r.planLine.quarter, headcount: r.planLine.headcount, budget: r.planLine.budget == null ? "" : `${r.planLine.currency} ${r.planLine.budget.toLocaleString("en-US")} per ${r.planLine.period}` }
              : null,
    }));
}

/**
 * The owner answers a request. A yes applies what was asked: the job opens,
 * the offer is marked extended, the plan line is signed off. Either way the
 * reason is kept with it. Owner only; the caller checks the seat.
 */
export async function decideApproval(userId: string, ownerName: string, approvalId: string, approve: boolean, reason: string) {
  const a = await db.approval.findFirst({ where: { id: approvalId, userId } });
  if (!a) notFound("approval");
  if (a.status !== "PENDING") throw new UserError(`That request was already ${a.status.toLowerCase()}.`);
  const now = new Date();
  await db.$transaction(async (tx) => {
    await tx.approval.update({ where: { id: a.id }, data: { status: approve ? "APPROVED" : "DECLINED", decidedBy: ownerName, reason: reason.trim().slice(0, 2000), decidedAt: now } });
    if (!approve) return;
    if (a.kind === "JOB" && a.jobId) {
      const job = await tx.job.findFirst({ where: { id: a.jobId, userId, archivedAt: null } });
      if (job && job.status !== "OPEN") await tx.job.update({ where: { id: job.id }, data: { status: "OPEN", closedAt: null } });
    }
    if (a.kind === "OFFER" && a.offerId) {
      const o = await tx.offer.findFirst({ where: { id: a.offerId, userId, application: { archivedAt: null } } });
      if (o && o.status === "DRAFT") await tx.offer.update({ where: { id: o.id }, data: { status: "EXTENDED", statusAt: now } });
    }
    if (a.kind === "PLAN" && a.planLineId) await tx.planLine.updateMany({ where: { id: a.planLineId, userId }, data: { approvedAt: now } });
  });
  return (await listApprovals(userId, { take: 200 })).find((x) => x.id === a.id) ?? { id: a.id, status: approve ? "APPROVED" : "DECLINED" };
}

/** One sentence for a tool or a page when something waits for the owner. */
export function waitingSentence(kind: ApprovalKind) {
  const what = kind === "JOB" ? "Opening this job" : kind === "OFFER" ? "Extending this offer" : "This plan line";
  return `${what} needs the owner's sign-off, and they've been asked. It happens when they approve it; nothing went out.`;
}
