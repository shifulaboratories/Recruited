import fs from "node:fs";
import { defineConfig } from "prisma/config";

/**
 * What the Prisma CLI reads (migrate deploy on start, generate on install).
 * DATABASE_URL is still the one setting. Prisma 7 no longer reads .env by
 * itself, so a local .env is loaded here when there is one; a host sets the
 * variable directly. `generate` runs without a database (npm ci, the image
 * build), so a missing URL is only an error for commands that connect.
 */
if (!process.env.DATABASE_URL && fs.existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
