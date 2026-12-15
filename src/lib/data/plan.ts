import { db } from "@/lib/db";
import { notFound, UserError } from "@/lib/data/errors";
import { gate, SYSTEM_ACTOR, type Actor } from "@/lib/data/approvals";

/**
 * The hiring plan: the roles the team means to open, each with a quarter, a
 * target start, a budget and a headcount. A job opened from a line points
 * back to it (create_job plan_line_id), and the line's state is worked out
 * from that job: planned, open, filled (hires reach the headcount), or
 * dropped. While approvals are on, a teammate's new line waits for the
 * owner's sign-off, and a job opened from a signed-off line doesn't ask again.
 *
 * userId first everywhere.
 */

export const PLAN_PERIODS = ["hour", "month", "year"] as const;

export type PlanLineInput = {
  id?: string;
  title?: string;
  team?: string;
  quarter?: string;
  targetStart?: string | null;
  budget?: number | null;
  currency?: string;
  period?: string;
  headcount?: number;
  notes?: string;
  /** PLANNED or DROPPED. */
  status?: string;
};

function clean(input: PlanLineInput) {
  if (input.title !== undefined && !input.title.trim()) throw new UserError("A plan line needs a title: the role.");
  if (input.period !== undefined && !(PLAN_PERIODS as readonly string[]).includes(input.period)) throw new UserError("period is hour, month or year.");
  if (input.headcount !== undefined && (!Number.isInteger(input.headcount) || input.headcount < 1 || input.headcount > 500)) throw new UserError("headcount is a whole number from 1.");
  if (input.budget != null && (!Number.isInteger(input.budget) || input.budget < 0)) throw new UserError("budget is a whole number, the most the hire may cost per period.");
  if (input.status !== undefined && !["PLANNED", "DROPPED"].includes(input.status)) throw new UserError("status is PLANNED or DROPPED. Open and filled follow from the job.");
  let targetStart: Date | null | undefined = undefined;
  if (input.targetStart !== undefined) {
    targetStart = input.targetStart ? new Date(input.targetStart) : null;
    if (targetStart && Number.isNaN(targetStart.getTime())) throw new UserError("target_start isn't a date. Use ISO, e.g. 2027-03-01.");
  }
  const data: Record<string, unknown> = {};
  if (input.title !== undefined) data.title = input.title.trim().slice(0, 200);
  if (input.team !== undefined) data.team = input.team.trim().slice(0, 120);
  if (input.quarter !== undefined) data.quarter = input.quarter.trim().slice(0, 40);
  if (targetStart !== undefined) data.targetStart = targetStart;
  if (input.budget !== undefined) data.budget = input.budget;
  if (input.currency !== undefined) data.currency = input.currency.trim().toUpperCase().slice(0, 3) || "USD";
  if (input.period !== undefined) data.period = input.period;
  if (input.headcount !== undefined) data.headcount = input.headcount;
  if (input.notes !== undefined) data.notes = input.notes.trim().slice(0, 4000);
  if (input.status !== undefined) data.status = input.status;
  return data;
}

/** Add or change plan lines. Each with an id changes only what's sent; each without one is added. */
export async function savePlanLines(userId: string, lines: PlanLineInput[], actor: Actor = SYSTEM_ACTOR) {
  if (!lines.length) throw new UserError("Send at least one line.");
  if (lines.length > 50) throw new UserError("Send at most 50 lines at a time.");
  const saved: string[] = [];
  const waiting: string[] = [];
  for (const line of lines) {
    const data = clean(line);
    if (line.id) {
      const had = await db.planLine.findFirst({ where: { id: line.id, userId }, select: { id: true } });
      if (!had) notFound("hiring-plan line");
      await db.planLine.update({ where: { id: had.id }, data });
      saved.push(had.id);
      continue;
    }
    if (!line.title?.trim()) throw new UserError("A new plan line needs a title: the role.");
    const created = await db.planLine.create({ data: { userId, ...(data as { title: string }) } });
    const pending = await gate(userId, actor, { kind: "PLAN", planLineId: created.id });
    if (pending) waiting.push(created.id);
    else await db.planLine.update({ where: { id: created.id }, data: { approvedAt: new Date() } });
    saved.push(created.id);
  }
  return { saved, waitingForApproval: waiting };
}

export async function deletePlanLine(userId: string, id: string) {
  const line = await db.planLine.findFirst({ where: { id, userId }, select: { id: true } });
  if (!line) notFound("hiring-plan line");
  await db.planLine.delete({ where: { id: line.id } });
}

/** The plan, by quarter then target start, each line with its job and where it stands. */
export async function hiringPlan(userId: string) {
  const lines = await db.planLine.findMany({
    where: { userId },
    orderBy: [{ quarter: "asc" }, { targetStart: "asc" }, { createdAt: "asc" }],
    include: {
      jobs: { where: { archivedAt: null }, select: { id: true, title: true, status: true, applications: { where: { archivedAt: null }, select: { stage: true } } } },
      approvals: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, status: true, reason: true, decidedBy: true } },
    },
  });
  return lines.map((l) => {
    const hired = l.jobs.reduce((n, j) => n + j.applications.filter((a) => a.stage === "HIRED").length, 0);
    const open = l.jobs.some((j) => j.status === "OPEN");
    const approval = l.approvals[0] ?? null;
    const state =
      l.status === "DROPPED"
        ? "DROPPED"
        : hired >= l.headcount
          ? "FILLED"
          : open
            ? "OPEN"
            : !l.approvedAt
              ? approval?.status === "DECLINED"
                ? "DECLINED"
                : "WAITING_FOR_APPROVAL"
              : "PLANNED";
    return {
      id: l.id,
      title: l.title,
      team: l.team,
      quarter: l.quarter,
      targetStart: l.targetStart,
      budget: l.budget,
      currency: l.currency,
      period: l.period,
      headcount: l.headcount,
      hired,
      notes: l.notes,
      state,
      approved: !!l.approvedAt,
      approval: approval && approval.status !== "APPROVED" ? approval : null,
      jobs: l.jobs.map((j) => ({ id: j.id, title: j.title, status: j.status, applicants: j.applications.length })),
    };
  });
}
