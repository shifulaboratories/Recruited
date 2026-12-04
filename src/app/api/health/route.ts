import { readdir } from "node:fs/promises";
import path from "node:path";
import { db } from "@/lib/db";
import pkg from "../../../../package.json";

export const dynamic = "force-dynamic";

/**
 * For the host's health check (Railway, Compose, Docker) and for anyone
 * wondering whether the instance is up. Public on purpose and says nothing
 * about any workspace: whether the database answers, whether every migration
 * in this build has been applied, and the version.
 *
 * 200 when the database answers, 503 when it doesn't. Pending migrations are
 * reported but stay 200: the start command applies them before the server
 * listens, so seeing one here means a deploy is mid-way, not that it's down.
 */
export async function GET() {
  const version = pkg.version;
  try {
    await db.$queryRaw`SELECT 1`;
  } catch {
    return Response.json({ ok: false, version, database: "unreachable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
  let migrations: "current" | "pending" | "unknown" = "unknown";
  try {
    const dir = path.join(process.cwd(), "prisma", "migrations");
    const shipped = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
    const applied = await db.$queryRaw<{ migration_name: string }[]>`
      SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
    const done = new Set(applied.map((r) => r.migration_name));
    migrations = shipped.every((m) => done.has(m)) ? "current" : "pending";
  } catch {
    // No migrations folder beside the server, or no migrations table yet: say so rather than guess.
  }
  return Response.json({ ok: true, version, database: "ok", migrations }, { headers: { "cache-control": "no-store" } });
}
