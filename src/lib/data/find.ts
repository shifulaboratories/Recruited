import { db } from "@/lib/db";
import { jobScope } from "@/lib/team";

/**
 * The quick switcher's search (Cmd+K): jobs by title and applicants by name,
 * email or role, a few of each, lean enough to run on every keystroke. userId
 * first; jobIds narrows a hiring manager to their jobs. Archived jobs and
 * applications never show. No tool: an assistant finds people with
 * list_applications' search, and this only feeds a screen's navigation.
 */
export async function quickFind(userId: string, query: string, opts: { jobIds?: string[]; limit?: number } = {}) {
  const q = query.trim().slice(0, 100);
  const take = Math.min(opts.limit ?? 6, 20);
  if (!q) return { jobs: [], applicants: [] };
  const contains = { contains: q, mode: "insensitive" as const };
  const [jobs, applicants] = await Promise.all([
    db.job.findMany({
      where: { userId, archivedAt: null, title: contains, ...(opts.jobIds ? { id: { in: opts.jobIds } } : {}) },
      orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
      take,
      select: { id: true, title: true, status: true },
    }),
    db.application.findMany({
      where: {
        userId,
        archivedAt: null,
        job: { archivedAt: null },
        ...jobScope(undefined, opts.jobIds),
        OR: [{ candidate: { name: contains } }, { candidate: { email: contains } }, { job: { title: contains } }],
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take,
      select: { id: true, stage: true, tier: true, proposedTier: true, candidate: { select: { name: true } }, job: { select: { title: true } } },
    }),
  ]);
  return {
    jobs: jobs.map((j) => ({ id: j.id, title: j.title, status: j.status })),
    applicants: applicants.map((a) => ({ id: a.id, name: a.candidate.name, job: a.job.title, stage: a.stage, tier: a.tier ?? a.proposedTier })),
  };
}
