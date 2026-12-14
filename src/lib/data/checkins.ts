import { db } from "@/lib/db";
import { notFound, UserError } from "@/lib/data/errors";

/**
 * 30, 60 and 90-day check-ins on every hire: how it's going, as the hiring
 * person sees it. They're due from the start date on the accepted offer, or
 * the day the application reached HIRED when there's none. Nothing is made
 * when someone is hired; a check-in is a row only once it's recorded, and
 * what's due is worked out from the hires. listing_report counts who stayed,
 * so the boards that bring people who last show up. userId first everywhere.
 */

export const CHECK_IN_DAYS = [30, 60, 90] as const;
export const CHECK_IN_OUTCOMES = ["STAYING", "AT_RISK", "LEFT"] as const;
export type CheckInOutcome = (typeof CHECK_IN_OUTCOMES)[number];

const DAY = 86_400_000;

type Hire = {
  id: string;
  updatedAt: Date;
  offers: { startDate: Date | null; status: string }[];
  stageChanges: { at: Date }[];
};

const HIRE_SELECT = {
  id: true,
  updatedAt: true,
  offers: { orderBy: { version: "desc" as const }, take: 1, select: { startDate: true, status: true } },
  stageChanges: { where: { to: "HIRED" as const }, orderBy: { at: "desc" as const }, take: 1, select: { at: true } },
};

/** When the hire started: the accepted offer's start date, else the day they were moved to HIRED. */
export function startOf(h: Hire): Date {
  const o = h.offers[0];
  if (o?.startDate && o.status === "ACCEPTED") return o.startDate;
  return h.stageChanges[0]?.at ?? h.updatedAt;
}

/** Every check-in for one hire, recorded or not, with when it's due. Null when they aren't HIRED. */
export async function checkInsFor(userId: string, applicationId: string) {
  const h = await db.application.findFirst({
    where: { id: applicationId, userId, archivedAt: null, stage: "HIRED", job: { archivedAt: null } },
    select: { ...HIRE_SELECT, checkIns: true },
  });
  if (!h) return null;
  const start = startOf(h);
  return CHECK_IN_DAYS.map((day) => {
    const row = h.checkIns.find((c) => c.day === day);
    return {
      day,
      dueAt: new Date(start.getTime() + day * DAY),
      outcome: row?.outcome || null,
      note: row?.note ?? "",
      doneAt: row?.doneAt ?? null,
    };
  });
}

/**
 * Record one check-in. Adding the same day again replaces it, so a correction
 * is the same call. Only for applicants who are HIRED.
 */
export async function recordCheckIn(userId: string, applicationId: string, input: { day: number; outcome: string; note?: string }) {
  if (!(CHECK_IN_DAYS as readonly number[]).includes(input.day)) throw new UserError("day is 30, 60 or 90.");
  const outcome = input.outcome?.toUpperCase();
  if (!(CHECK_IN_OUTCOMES as readonly string[]).includes(outcome)) throw new UserError(`outcome is one of ${CHECK_IN_OUTCOMES.join(", ")}.`);
  const h = await db.application.findFirst({ where: { id: applicationId, userId, archivedAt: null, job: { archivedAt: null } }, select: { ...HIRE_SELECT, stage: true } });
  if (!h) notFound("application");
  if (h.stage !== "HIRED") throw new UserError("Check-ins are for people you hired. Move them to HIRED first.");
  const dueAt = new Date(startOf(h).getTime() + input.day * DAY);
  const note = (input.note ?? "").trim().slice(0, 4000);
  await db.checkIn.upsert({
    where: { applicationId_day: { applicationId: h.id, day: input.day } },
    create: { userId, applicationId: h.id, day: input.day, dueAt, outcome, note, doneAt: new Date() },
    update: { outcome, note, doneAt: new Date(), dueAt },
  });
  return checkInsFor(userId, h.id);
}

/** Check-ins due by now and not yet recorded, oldest first: for the daily brief and Today. jobIds narrows to a hiring manager's jobs. */
export async function dueCheckIns(userId: string, opts: { now?: Date; jobIds?: string[] } = {}) {
  const now = opts.now ?? new Date();
  const hires = await db.application.findMany({
    where: { userId, archivedAt: null, stage: "HIRED", job: { archivedAt: null }, ...(opts.jobIds ? { jobId: { in: opts.jobIds } } : {}) },
    select: { ...HIRE_SELECT, candidate: { select: { name: true } }, job: { select: { id: true, title: true } }, checkIns: { select: { day: true } } },
    take: 500,
  });
  const due: { applicationId: string; name: string; job: string; jobId: string; day: number; dueAt: Date }[] = [];
  for (const h of hires) {
    const start = startOf(h);
    for (const day of CHECK_IN_DAYS) {
      const at = new Date(start.getTime() + day * DAY);
      // Only the latest one due: a 90-day that's due makes the 30 and 60 moot.
      if (at <= now && !h.checkIns.some((c) => c.day >= day)) {
        const later = CHECK_IN_DAYS.find((d) => d > day && start.getTime() + d * DAY <= now.getTime());
        if (later) continue;
        due.push({ applicationId: h.id, name: h.candidate.name, job: h.job.title, jobId: h.job.id, day, dueAt: at });
      }
    }
  }
  return due.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
}

/**
 * Who stayed, per listing of a job: hires, how many have a check-in, how many
 * left, and how many were still there at 90 days. Keyed by listing id, with ""
 * for hires that came without one.
 */
export async function retentionByListing(userId: string, jobId: string) {
  const hires = await db.application.findMany({
    where: { userId, jobId, archivedAt: null, stage: "HIRED" },
    select: { listingId: true, checkIns: { select: { day: true, outcome: true } } },
  });
  const out = new Map<string, { hires: number; checkedIn: number; left: number; stayed90: number }>();
  for (const h of hires) {
    const key = h.listingId ?? "";
    const r = out.get(key) ?? { hires: 0, checkedIn: 0, left: 0, stayed90: 0 };
    r.hires++;
    if (h.checkIns.length) r.checkedIn++;
    if (h.checkIns.some((c) => c.outcome === "LEFT")) r.left++;
    else if (h.checkIns.some((c) => c.day === 90 && c.outcome !== "LEFT")) r.stayed90++;
    out.set(key, r);
  }
  return out;
}
