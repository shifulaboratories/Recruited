import { db, SLOW_MS } from "@/lib/db";
import { UserError } from "@/lib/data/errors";
import { addressWarning, publicAddress, sleepWhenIdle, spamCheckStatus } from "@/lib/data/settings";
import { IDLE_AFTER_MS, lastActivity } from "@/lib/idle";
import { monthlyEstimate, RAILWAY_RATES } from "@/lib/cost";

/**
 * The instance's own health: whether the database answers, which migration it
 * is on, and the errors the server caught. Instance-level, not content: the
 * counts are totals, the errors are where and what failed, and nothing here
 * reads a job, a candidate or an answer. Owner only.
 */

const KEEP = 1000;

/**
 * Keep a caught server error for the owner to read later. Never throws: a
 * failure to log must not turn into a second failure for the person waiting.
 */
export async function recordError(where: string, error: unknown, opts: { quiet?: boolean } = {}) {
  // quiet: Next has already printed it (a render error), so don't print it twice.
  if (!opts.quiet) console.error(`[${where}]`, error);
  try {
    const message = (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 500);
    await db.errorEvent.create({ data: { where: where.slice(0, 80), message } });
    if (Math.random() < 0.05) {
      const cutoff = await db.errorEvent.findFirst({ orderBy: { createdAt: "desc" }, skip: KEEP, select: { createdAt: true } });
      if (cutoff) await db.errorEvent.deleteMany({ where: { createdAt: { lte: cutoff.createdAt } } });
    }
  } catch {
    // The console line above is the fallback.
  }
}

export async function instanceHealth(userId: string) {
  const me = await db.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (me?.role !== "OWNER") throw new UserError("Only the instance's owner can read its health.");
  const started = Date.now();
  await db.$queryRaw`SELECT 1`;
  const dbMs = Date.now() - started;
  const migrations = await db.$queryRaw<{ migration_name: string; finished_at: Date | null }[]>`
    SELECT migration_name, finished_at FROM "_prisma_migrations" ORDER BY started_at DESC LIMIT 1`;
  const week = new Date(Date.now() - 7 * 86400_000);
  const { lastRuns } = await import("@/lib/data/scheduled");
  const [users, jobs, applications, errorsThisWeek, recentErrors, spam, address, loop, alerted, slowThisWeek, slowest, use, sleeping] = await Promise.all([
    db.user.count(),
    db.job.count({ where: { archivedAt: null } }),
    db.application.count({ where: { archivedAt: null, job: { archivedAt: null } } }),
    db.errorEvent.count({ where: { createdAt: { gte: week } } }),
    db.errorEvent.findMany({ orderBy: { createdAt: "desc" }, take: 20, select: { where: true, message: true, createdAt: true } }),
    spamCheckStatus(),
    publicAddress(),
    lastRuns(),
    lastErrorAlert(),
    db.slowQuery.count({ where: { createdAt: { gte: week } } }),
    db.slowQuery.findMany({ where: { createdAt: { gte: week } }, orderBy: { ms: "desc" }, take: 10, select: { ms: true, query: true, createdAt: true } }),
    usage(),
    sleepWhenIdle(),
  ]);
  return {
    database: { ok: true, roundTripMs: dbMs, latestMigration: migrations[0]?.migration_name ?? null, migrationFinished: !!migrations[0]?.finished_at },
    totals: { accounts: users, jobs, applications },
    spamCheck: spam.on ? "on" : "off",
    publicAddress: { address, warning: address ? addressWarning(address) : "Not set: links use whatever address each request came in on." },
    errors: { lastSevenDays: errorsThisWeek, recent: recentErrors, alertAt: `${ALERT_AT} in an hour, mailed to the owner at most once a day`, lastAlertSent: alerted },
    backgroundJobs: loop,
    slowQueries: { thresholdMs: SLOW_MS, lastSevenDays: slowThisWeek, slowest: slowest.map((q) => ({ ms: q.ms, query: q.query.slice(0, 240), at: q.createdAt })) },
    usage: use,
    sleepWhenIdle: { on: sleeping, idleAfterMinutes: IDLE_AFTER_MS / 60_000, lastActivity: lastActivity() },
  };
}

// ---------------------------------------------------------------------------
// What the instance uses, and roughly what that costs. The app can't read the
// host's bill, so it reports what it can measure (this process's memory, the
// database's size, the files and mail each workspace accounts for) and prices
// it at Railway's published rates, labelled as an estimate. The host's own
// usage page is the authority. Per workspace it is sizes and counts only:
// which company holds how many bytes, never what any of it says.
// ---------------------------------------------------------------------------

async function usage() {
  const month = new Date(Date.now() - 30 * 86400_000);
  // Sizes and counts include archived records on purpose: they still take up
  // the bytes this reports, until the retention sweep or a person deletes them.
  const [size, files, apps, sent] = await Promise.all([
    db.$queryRaw<{ bytes: bigint }[]>`SELECT pg_database_size(current_database()) AS bytes`,
    db.upload.groupBy({ by: ["userId"], _sum: { size: true }, _count: { _all: true } }),
    db.application.groupBy({ by: ["userId"], _count: { _all: true } }),
    db.message.groupBy({ by: ["userId"], where: { sentVia: "mailbox", sentAt: { gte: month } }, _count: { _all: true } }),
  ]);
  const ids = Array.from(new Set([...files, ...apps, ...sent].map((r) => r.userId)));
  const names = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, companyName: true } });
  const databaseBytes = Number(size[0]?.bytes ?? 0);
  const memoryBytes = process.memoryUsage().rss;
  const workspaces = ids
    .map((id) => {
      const f = files.find((r) => r.userId === id);
      return {
        company: names.find((n) => n.id === id)?.companyName || "(no company name)",
        applications: apps.find((r) => r.userId === id)?._count._all ?? 0,
        files: f?._count._all ?? 0,
        fileBytes: f?._sum.size ?? 0,
        mailSentLast30Days: sent.find((r) => r.userId === id)?._count._all ?? 0,
      };
    })
    .sort((a, b) => b.fileBytes - a.fileBytes || b.applications - a.applications)
    .slice(0, 20);
  return {
    appMemoryBytes: memoryBytes,
    databaseBytes,
    fileBytes: files.reduce((n, r) => n + (r._sum.size ?? 0), 0),
    estimatedMonthlyUsd: { ...monthlyEstimate({ memoryBytes, storedBytes: databaseBytes }), rates: RAILWAY_RATES, note: "This app process awake all month plus the database's size on disk, at Railway's rates. The database server's own memory isn't visible from here, and sleeping when idle cuts the memory part by the share of time asleep." },
    workspaces,
  };
}

// ---------------------------------------------------------------------------
// Is there a newer release? The owner's health tab asks GitHub once a day and
// keeps the answer in a Setting. It says what's new and how to upgrade; it
// never upgrades anything. A failed check is quiet: it just says unknown.
// ---------------------------------------------------------------------------

const RELEASE_KEY = "release.latest";
const RELEASES = "https://api.github.com/repos/shifulaboratories/Recruited/releases/latest";

/** "0.10.1" > "0.9.3". Anything that isn't three numbers compares as older. */
export function newerThan(a: string, b: string) {
  const parse = (v: string) => (/^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim()) ?? []).slice(1).map(Number);
  const x = parse(a);
  const y = parse(b);
  if (x.length !== 3) return false;
  if (y.length !== 3) return true;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

export async function latestRelease(current: string, now = new Date()): Promise<{ latest: string | null; url: string | null; newer: boolean }> {
  const row = await db.setting.findUnique({ where: { key: RELEASE_KEY } });
  let cached: { version: string; url: string; checkedAt: number } | null = null;
  try {
    cached = row ? JSON.parse(row.value) : null;
  } catch {
    cached = null;
  }
  if (!cached || now.getTime() - cached.checkedAt > 86400_000) {
    try {
      const r = await fetch(RELEASES, { headers: { accept: "application/vnd.github+json", "user-agent": "recruited-update-check" }, signal: AbortSignal.timeout(4000) });
      if (r.ok) {
        const j = (await r.json()) as { tag_name?: string; html_url?: string };
        cached = { version: (j.tag_name ?? "").replace(/^v/, ""), url: j.html_url ?? "", checkedAt: now.getTime() };
        const value = JSON.stringify(cached);
        await db.setting.upsert({ where: { key: RELEASE_KEY }, create: { key: RELEASE_KEY, value }, update: { value } });
      }
    } catch {
      // Offline, rate-limited or blocked: keep what we had.
    }
  }
  if (!cached?.version) return { latest: null, url: null, newer: false };
  return { latest: cached.version, url: cached.url || null, newer: newerThan(cached.version, current) };
}

// ---------------------------------------------------------------------------
// A spike of server errors, mailed to the instance's owner. The background loop
// calls errorAlert every fifteen minutes; it writes only when the last hour
// caught ALERT_AT errors or more, and at most once a day, so a broken mail
// server or a bad deploy is one email, not a flood. It goes out through the
// owner's own connected mailbox, from their address to their address; with no
// mailbox connected there is nothing to send with, and Settings, Health still
// shows the count. It says where and what failed, never whose data.
// ---------------------------------------------------------------------------

export const ALERT_AT = 20;
const ALERT_KEY = "alert.errors.lastSent";

export async function errorAlert(now = new Date()): Promise<{ errorsLastHour: number; sent: boolean; reason?: string }> {
  const hourAgo = new Date(now.getTime() - 3600_000);
  const errorsLastHour = await db.errorEvent.count({ where: { createdAt: { gte: hourAgo } } });
  if (errorsLastHour < ALERT_AT) return { errorsLastHour, sent: false };
  const last = await db.setting.findUnique({ where: { key: ALERT_KEY } });
  if (last && now.getTime() - Number(last.value) < 86400_000) return { errorsLastHour, sent: false, reason: "already sent one in the last day" };
  const owner = await db.user.findFirst({ where: { role: "OWNER" }, orderBy: { createdAt: "asc" }, select: { id: true, email: true, name: true } });
  const mailbox = owner ? await db.mailbox.findUnique({ where: { userId: owner.id } }) : null;
  if (!owner || !mailbox) return { errorsLastHour, sent: false, reason: "the owner has no mailbox connected" };
  const recent = await db.errorEvent.findMany({ where: { createdAt: { gte: hourAgo } }, orderBy: { createdAt: "desc" }, take: 10, select: { where: true, message: true, createdAt: true } });
  const address = await publicAddress();
  const { sendSmtp } = await import("@/lib/smtp");
  const text = [
    `Your Recruited server caught ${errorsLastHour} errors in the last hour.`,
    "",
    "The newest:",
    ...recent.map((e) => `  ${e.createdAt.toISOString().slice(11, 16)} UTC  ${e.where}: ${e.message}`),
    "",
    `The full list is in Settings, Health${address ? ` (${address}/settings?tab=health)` : ""}, and your assistant can read it with instance_health.`,
    "You'll get at most one of these a day.",
  ].join("\n");
  // Claim the day before sending: two replicas mustn't both write.
  const value = String(now.getTime());
  const claimed = last
    ? (await db.setting.updateMany({ where: { key: ALERT_KEY, value: last.value }, data: { value } })).count === 1
    : await db.setting.create({ data: { key: ALERT_KEY, value } }).then(() => true, () => false);
  if (!claimed) return { errorsLastHour, sent: false, reason: "another server sent it" };
  await sendSmtp(
    { host: mailbox.host, port: mailbox.port, security: mailbox.security, username: mailbox.username, password: mailbox.password },
    { fromEmail: mailbox.fromEmail, fromName: mailbox.fromName, to: owner.email, toName: owner.name, subject: `Recruited: ${errorsLastHour} server errors in the last hour`, text },
  );
  return { errorsLastHour, sent: true };
}

/** When the last error alert went out, for the health tab. */
export async function lastErrorAlert(): Promise<Date | null> {
  const row = await db.setting.findUnique({ where: { key: ALERT_KEY } });
  return row ? new Date(Number(row.value)) : null;
}
