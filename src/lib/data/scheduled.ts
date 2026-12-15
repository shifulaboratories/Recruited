import { db } from "@/lib/db";
import { errorAlert, recordError } from "@/lib/data/system";
import { retentionSweep } from "@/lib/data/privacy";
import { retryReceipts, sendReminders, sendScheduled } from "@/lib/data/mailbox";
import { runDueOffsiteBackups } from "@/lib/data/offsite";
import { sendBriefs } from "@/lib/data/brief-mail";
import { checkReplies } from "@/lib/data/replies";
import { sleepWhenIdle } from "@/lib/data/settings";
import { asLoop, loopShouldTick, rememberSleepWhenIdle } from "@/lib/idle";

/**
 * The background loop. Each job records when it last ran in a Setting, and
 * the loop runs whichever are due, so a host that restarts every few hours
 * still gets its daily retention sweep (a setInterval of a day never reached
 * its first tick there). Instance-level: each job walks every workspace by
 * that workspace's own userId.
 *
 * Two replicas may both see a job due; claim() lets only the one whose update
 * lands run it. Every job is idempotent anyway, so a double run costs time,
 * not data.
 */

const MINUTE = 60_000;

export const JOBS = {
  retention: { every: 24 * 60 * MINUTE, run: (now: Date) => retentionSweep(now) },
  receipts: { every: 15 * MINUTE, run: (now: Date) => retryReceipts(now) },
  alerts: { every: 15 * MINUTE, run: (now: Date) => errorAlert(now) },
  reminders: { every: 15 * MINUTE, run: (now: Date) => sendReminders(now) },
  // Hourly, so each workspace's nightly upload lands within an hour of its time; each runs once a day.
  offsite: { every: 60 * MINUTE, run: (now: Date) => runDueOffsiteBackups(now) },
  briefs: { every: 15 * MINUTE, run: (now: Date) => sendBriefs(now) },
  replies: { every: 15 * MINUTE, run: (now: Date) => checkReplies(now) },
  later: { every: 5 * MINUTE, run: (now: Date) => sendScheduled(now) },
  prune: {
    every: 24 * 60 * MINUTE,
    // The rate-limit table grows a row per public post; an hour's window is useless after a day.
    run: async (now: Date) => ({ rateHits: (await db.rateHit.deleteMany({ where: { window: { lt: new Date(now.getTime() - 24 * 60 * MINUTE) } } })).count }),
  },
} as const;
export type JobName = keyof typeof JOBS;

const key = (name: JobName) => `loop.${name}.lastRun`;

/** Take the job for this run if it's due and nobody else took it. */
async function claim(name: JobName, now: Date) {
  const k = key(name);
  const row = await db.setting.findUnique({ where: { key: k } });
  const last = row ? Number(row.value) : 0;
  if (now.getTime() - last < JOBS[name].every) return false;
  if (!row) {
    try {
      await db.setting.create({ data: { key: k, value: String(now.getTime()) } });
      return true;
    } catch {
      return false; // another process created it first
    }
  }
  const won = await db.setting.updateMany({ where: { key: k, value: row.value }, data: { value: String(now.getTime()) } });
  return won.count === 1;
}

/** Run every job that's due. Never throws. Returns what ran and what each did. */
export async function runDue(now = new Date()) {
  return asLoop(async () => {
    const ran: Record<string, unknown> = {};
    for (const name of Object.keys(JOBS) as JobName[]) {
      try {
        if (await claim(name, now)) ran[name] = await JOBS[name].run(now);
      } catch (e) {
        await recordError(`loop-${name}`, e);
      }
    }
    return ran;
  });
}

/**
 * One tick of the timer in src/instrumentation.ts. With "sleep when idle" on
 * and nothing happening, it does nothing at all, not even read the setting,
 * so the host sees no traffic and can stop the instance (src/lib/idle.ts).
 * Otherwise it re-reads the setting and runs what's due. Never throws.
 */
export async function tick(now = new Date()) {
  if (!loopShouldTick(now.getTime())) return null;
  try {
    rememberSleepWhenIdle(await asLoop(() => sleepWhenIdle()));
  } catch {
    // The database is down; runDue records it.
  }
  return runDue(now);
}

/** When each job last ran, for the health tab. */
export async function lastRuns() {
  const rows = await db.setting.findMany({ where: { key: { startsWith: "loop." } } });
  return Object.fromEntries(
    (Object.keys(JOBS) as JobName[]).map((n) => {
      const v = rows.find((r) => r.key === key(n))?.value;
      return [n, v ? new Date(Number(v)) : null];
    }),
  ) as Record<JobName, Date | null>;
}
