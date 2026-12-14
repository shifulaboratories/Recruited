import { db } from "@/lib/db";

/**
 * "Recent from Claude": what connected assistants changed in a workspace, so a
 * person can see that it really did what it said. The MCP handler records every
 * call to a tool that isn't read-only, successful or not, with the ids it named
 * and nothing else. Reads resolve those ids to names now, so a deleted record
 * just shows as gone. The oldest rows past KEEP are pruned as new ones arrive.
 */

const KEEP = 500;

export async function recordToolCall(
  userId: string,
  input: { personId: string; tool: string; ok: boolean; jobId?: string; applicationId?: string; count?: number },
) {
  await db.toolCall.create({
    data: { userId, personId: input.personId, tool: input.tool, ok: input.ok, jobId: input.jobId ?? null, applicationId: input.applicationId ?? null, count: input.count ?? 0 },
  });
  // Prune now and then rather than on every write.
  if (Math.random() < 0.05) {
    const cutoff = await db.toolCall.findFirst({ where: { userId }, orderBy: { at: "desc" }, skip: KEEP, select: { at: true } });
    if (cutoff) await db.toolCall.deleteMany({ where: { userId, at: { lte: cutoff.at } } });
  }
}

/** The latest calls, newest first, with who made them and the names of what they touched. */
export async function recentToolCalls(userId: string, limit = 20, max = 100) {
  const rows = await db.toolCall.findMany({ where: { userId }, orderBy: { at: "desc" }, take: Math.min(Math.max(limit, 1), max) });
  const appIds = [...new Set(rows.map((r) => r.applicationId).filter((x): x is string => !!x))];
  const jobIds = [...new Set(rows.map((r) => r.jobId).filter((x): x is string => !!x))];
  const personIds = [...new Set(rows.map((r) => r.personId))];
  const [apps, jobs, people] = await Promise.all([
    db.application.findMany({ where: { userId, id: { in: appIds }, archivedAt: null }, select: { id: true, candidate: { select: { name: true } }, job: { select: { title: true } } } }),
    db.job.findMany({ where: { userId, id: { in: jobIds }, archivedAt: null }, select: { id: true, title: true } }),
    db.user.findMany({ where: { id: { in: personIds } }, select: { id: true, name: true, email: true } }),
  ]);
  const app = new Map(apps.map((a) => [a.id, a]));
  const job = new Map(jobs.map((j) => [j.id, j]));
  const person = new Map(people.map((p) => [p.id, p]));
  return rows.map((r) => ({
    id: r.id,
    tool: r.tool,
    ok: r.ok,
    at: r.at,
    by: person.get(r.personId)?.name || person.get(r.personId)?.email || "Someone",
    applicationId: r.applicationId && app.has(r.applicationId) ? r.applicationId : null,
    applicant: r.applicationId ? (app.get(r.applicationId)?.candidate.name ?? null) : null,
    jobId: r.jobId && job.has(r.jobId) ? r.jobId : null,
    job: r.jobId ? (job.get(r.jobId)?.title ?? app.get(r.applicationId ?? "")?.job.title ?? null) : (app.get(r.applicationId ?? "")?.job.title ?? null),
    count: r.count,
  }));
}

const cell = (v: unknown) => {
  const t = v instanceof Date ? v.toISOString() : String(v ?? "");
  // Quote every cell; a leading = + - @ would run as a formula in a spreadsheet.
  return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`;
};

/** Everything the workspace still keeps (the last 500), as CSV for a spreadsheet: Jobs, Recent from Claude, Download. */
export async function toolCallsCsv(userId: string, titles: Map<string, string>) {
  const rows = await recentToolCalls(userId, KEEP, KEEP);
  const head = ["When (UTC)", "Who", "What", "Tool", "Went through", "Applicant", "Job", "How many"];
  const lines = rows.map((r) => [r.at, r.by, titles.get(r.tool) ?? r.tool, r.tool, r.ok ? "yes" : "no", r.applicant ?? "", r.job ?? "", r.count || ""].map(cell).join(","));
  return [head.map(cell).join(","), ...lines].join("\r\n") + "\r\n";
}
