import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { noteQuery } from "@/lib/timing";
import { noteActivity } from "@/lib/idle";

/**
 * One client per process. Every query reports its duration: to the request's
 * Server-Timing (src/lib/timing.ts), and, when it took SLOW_MS or longer, to
 * the SlowQuery table instance health reads. Only the SQL is kept, with its
 * $1 placeholders: never the parameters, which carry names and answers.
 *
 * Prisma 7 talks to Postgres through the `pg` driver (a driver adapter) instead
 * of its own engine binary, so there's no engine to ship in the image and
 * nothing native to build on arm64. pg has no connection timeout by default;
 * Prisma 6 gave up after 5 seconds, and a page that hangs forever on a dead
 * database is worse than an error.
 */
export const SLOW_MS = 500;
const KEEP_SLOW = 200;

function makeClient() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5_000 });
  const client = new PrismaClient({
    adapter,
    log: [{ emit: "event", level: "query" }, ...(process.env.NODE_ENV === "development" ? (["warn", "error"] as const) : (["error"] as const))],
  });
  client.$on("query", (e) => {
    if (e.duration >= SLOW_MS && !e.query.includes('"SlowQuery"')) void keepSlow(client, e.query, e.duration);
  });
  // Timed here rather than in $on: the query event fires outside the request's
  // async context, so it can't tell which request a query belonged to.
  return client.$extends({
    query: {
      async $allOperations({ args, query }) {
        const started = performance.now();
        // Anything but the background loop counts as the instance being in use (src/lib/idle.ts).
        noteActivity();
        try {
          return await query(args);
        } finally {
          noteQuery(performance.now() - started);
        }
      },
    },
  });
}

// The same statement is kept at most once a minute per process, so a slow page
// opened by the whole team doesn't fill the table with one line.
const lastKept = new Map<string, number>();

async function keepSlow(client: PrismaClient, query: string, ms: number) {
  const sql = query.slice(0, 500);
  const now = Date.now();
  if ((lastKept.get(sql) ?? 0) > now - 60_000) return;
  lastKept.set(sql, now);
  if (lastKept.size > 500) lastKept.clear();
  try {
    await client.slowQuery.create({ data: { query: sql, ms: Math.round(ms) } });
    if (Math.random() < 0.05) {
      const cutoff = await client.slowQuery.findFirst({ orderBy: { createdAt: "desc" }, skip: KEEP_SLOW, select: { createdAt: true } });
      if (cutoff) await client.slowQuery.deleteMany({ where: { createdAt: { lte: cutoff.createdAt } } });
    }
  } catch {
    // Housekeeping: a failure here must not become the request's failure.
  }
}

type Client = ReturnType<typeof makeClient>;
const globalForPrisma = globalThis as unknown as { prisma?: Client };

export const db = globalForPrisma.prisma ?? makeClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
