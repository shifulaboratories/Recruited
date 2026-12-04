import type { Stage } from "@prisma/client";
import { db } from "@/lib/db";
import { requireJob } from "@/lib/data/jobs";
import { boardByKey } from "@/lib/boards";
import { jobScope } from "@/lib/team";

/**
 * Hiring reports: how far applicants get, how long they wait in each stage,
 * how long a hire takes and where hires came from. Read from applications and
 * their StageChange rows. Moves before stage history existed (December 2026)
 * aren't known, so an older applicant counts as having reached the stage they're
 * on, and adds nothing to time in stage.
 */

const FUNNEL: Stage[] = ["NEW", "SCREEN", "INTERVIEW", "OFFER", "HIRED"];
const DAY = 86_400_000;

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const days = (ms: number) => Math.round((ms / DAY) * 10) / 10;

export async function hiringReport(userId: string, opts: { jobId?: string; jobIds?: string[]; days?: number; now?: Date } = {}) {
  if (opts.jobId) await requireJob(userId, opts.jobId);
  const window = Math.min(Math.max(Math.round(opts.days ?? 90), 1), 730);
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - window * DAY);
  const apps = await db.application.findMany({
    where: { userId, archivedAt: null, job: { archivedAt: null }, createdAt: { gte: since }, ...jobScope(opts.jobId, opts.jobIds) },
    select: {
      id: true,
      stage: true,
      source: true,
      createdAt: true,
      listing: { select: { board: true } },
      stageChanges: { select: { from: true, to: true, at: true }, orderBy: { at: "asc" } },
    },
  });

  const reached: Record<string, number> = Object.fromEntries(FUNNEL.map((s) => [s, 0]));
  const stay: Record<string, number[]> = Object.fromEntries(FUNNEL.map((s) => [s, []]));
  const toHire: number[] = [];
  const hiresBySource = new Map<string, number>();
  const applicantsBySource = new Map<string, number>();
  let rejected = 0;

  for (const a of apps) {
    const source = a.listing ? (boardByKey(a.listing.board)?.name ?? a.listing.board) : a.source || "Added by hand";
    applicantsBySource.set(source, (applicantsBySource.get(source) ?? 0) + 1);
    // Furthest stage reached: anything they were moved to, or are on now. Rejected isn't a step forward.
    const seen = [a.stage, ...a.stageChanges.map((c) => c.to)].filter((s) => s !== "REJECTED");
    const furthest = Math.max(0, ...seen.map((s) => FUNNEL.indexOf(s)));
    for (let i = 0; i <= furthest; i++) reached[FUNNEL[i]]++;
    if (a.stage === "REJECTED") rejected++;
    // Time in a stage: from entering it (applying, for NEW) to the next move out, for stays that ended.
    let enteredAt = a.createdAt;
    let current: Stage = a.stageChanges[0]?.from ?? a.stage;
    for (const c of a.stageChanges) {
      if (c.from === current && FUNNEL.includes(current)) stay[current].push(c.at.getTime() - enteredAt.getTime());
      current = c.to;
      enteredAt = c.at;
    }
    if (a.stage === "HIRED") {
      hiresBySource.set(source, (hiresBySource.get(source) ?? 0) + 1);
      const hiredAt = a.stageChanges.find((c) => c.to === "HIRED")?.at;
      if (hiredAt) toHire.push(hiredAt.getTime() - a.createdAt.getTime());
    }
  }

  const applied = apps.length;
  return {
    window: { days: window, since: since.toISOString().slice(0, 10) },
    jobId: opts.jobId ?? null,
    applied,
    rejected,
    /** How many reached each stage, and the share of everyone who applied. */
    funnel: FUNNEL.map((s) => ({ stage: s, reached: reached[s], share: applied ? Math.round((reached[s] / applied) * 100) : 0 })),
    /** Median days spent in each stage, over stays that ended; null where none has. */
    medianDaysInStage: FUNNEL.filter((s) => s !== "HIRED").map((s) => ({ stage: s, days: stay[s].length ? days(median(stay[s])!) : null, stays: stay[s].length })),
    hires: reached.HIRED,
    /** Median days from applying to being moved to Hired, for hires with stage history. */
    medianDaysToHire: toHire.length ? days(median(toHire)!) : null,
    sources: [...applicantsBySource.entries()]
      .map(([source, applicants]) => ({ source, applicants, hires: hiresBySource.get(source) ?? 0 }))
      .sort((x, y) => y.hires - x.hires || y.applicants - x.applicants),
    note:
      "Stage history starts in December 2026: an applicant moved before then counts as reaching the stage they're on and adds nothing to the times. Archived applicants aren't counted.",
  };
}
