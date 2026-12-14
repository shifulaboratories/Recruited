import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

/**
 * The one database client. Prisma 7 talks to Postgres through the `pg` driver
 * (a driver adapter) instead of its own engine binary, so there's no engine
 * to ship in the image and nothing native to build on arm64.
 *
 * pg has no connection timeout by default; Prisma 6 gave up after 5 seconds,
 * and a page that hangs forever on a dead database is worse than an error.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function client() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5_000 });
  return new PrismaClient({ adapter, log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"] });
}

export const db = globalForPrisma.prisma ?? client();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
