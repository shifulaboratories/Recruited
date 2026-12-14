import { db } from "@/lib/db";
import { UserError } from "@/lib/data/errors";
import { recordError } from "@/lib/data/system";
import { exportWorkspace } from "@/lib/data/transfer";
import { putObject, type S3Target } from "@/lib/s3";

/**
 * A copy of the workspace's backup in a bucket of the owner's choosing, every
 * night, so losing the host doesn't mean losing the hiring history. It is the
 * same file as Settings, Advanced, Download a backup (files included), and
 * restores the same way, into an empty workspace.
 *
 * Per workspace, set by its owner (the tool is in OWNER_TOOLS and the action
 * checks the seat), to their own bucket: nothing here reads or writes another
 * workspace, and the instance's owner can't point someone else's backup anywhere. The secret is saved as typed (the server needs it to
 * sign) and never returned.
 *
 * Old copies are the bucket's business: a lifecycle rule that expires objects
 * after 30 days does it without Recruited listing or deleting anything there.
 */

export const EVERY_MS = 24 * 3600_000;

function view(b: Awaited<ReturnType<typeof db.offsiteBackup.findUnique>>) {
  if (!b) return { on: false as const };
  return {
    on: true as const,
    endpoint: b.endpoint,
    region: b.region,
    bucket: b.bucket,
    prefix: b.prefix,
    accessKeyId: b.accessKeyId,
    lastRunAt: b.lastRunAt,
    lastFile: b.lastKey || null,
    lastBytes: b.lastBytes,
    lastError: b.lastError || null,
    nextRunAfter: new Date((b.lastRunAt?.getTime() ?? Date.now()) + EVERY_MS),
  };
}

export async function getOffsiteBackup(userId: string) {
  return view(await db.offsiteBackup.findUnique({ where: { userId } }));
}

function target(b: { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string }): S3Target {
  return { endpoint: b.endpoint, region: b.region, bucket: b.bucket, accessKeyId: b.accessKeyId, secretAccessKey: b.secretAccessKey };
}

function fileName(prefix: string, now: Date) {
  return `${prefix}recruited-backup-${now.toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
}

/**
 * Turn it on or change it. Uploads a small test file first and saves nothing if
 * the bucket refuses it, so a saved target is one that worked. Leave the
 * secret empty to keep the saved one.
 */
export async function setOffsiteBackup(
  userId: string,
  input: { endpoint: string; region?: string; bucket: string; prefix?: string; accessKeyId: string; secretAccessKey?: string },
) {
  const existing = await db.offsiteBackup.findUnique({ where: { userId } });
  let endpoint: URL;
  try {
    endpoint = new URL(input.endpoint.trim());
  } catch {
    throw new UserError("endpoint is the bucket service's address, such as https://<account>.r2.cloudflarestorage.com or https://s3.us-east-1.amazonaws.com.");
  }
  // A local bucket over plain http only outside production, for the probe and a MinIO on a laptop.
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(endpoint.hostname);
  if (process.env.NODE_ENV === "production" ? endpoint.protocol !== "https:" || local : endpoint.protocol !== "https:" && !local)
    throw new UserError("The endpoint has to be an https address on the internet: the backup holds every applicant's answers and files.");
  const bucket = input.bucket.trim();
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new UserError("bucket is the bucket's name: lowercase letters, numbers, dots and dashes.");
  const region = (input.region ?? existing?.region ?? "auto").trim() || "auto";
  let prefix = (input.prefix ?? existing?.prefix ?? "").trim().replace(/^\/+/, "");
  if (prefix && !prefix.endsWith("/")) prefix += "/";
  const accessKeyId = input.accessKeyId.trim();
  const secretAccessKey = input.secretAccessKey?.trim() || existing?.secretAccessKey || "";
  if (!accessKeyId || !secretAccessKey) throw new UserError("Both the access key id and the secret access key are needed.");
  const data = { endpoint: endpoint.origin + endpoint.pathname.replace(/\/$/, ""), region, bucket, prefix, accessKeyId, secretAccessKey };
  try {
    await putObject(target(data), `${prefix}recruited-test.txt`, Buffer.from("Recruited can write here. This file is safe to delete.\n"), "text/plain");
  } catch (e) {
    throw new UserError(`Nothing was saved: the bucket refused a test upload (${e instanceof Error ? e.message : String(e)}). Check the endpoint, the bucket name, the region and that the key may write to it.`);
  }
  const b = await db.offsiteBackup.upsert({ where: { userId }, create: { userId, ...data }, update: { ...data, lastError: "" } });
  return view(b);
}

export async function removeOffsiteBackup(userId: string) {
  await db.offsiteBackup.deleteMany({ where: { userId } });
  return view(null);
}

/** Upload the workspace's backup now. Records the outcome either way; throws only a UserError for the caller to show. */
export async function runOffsiteBackup(userId: string, now = new Date()) {
  const b = await db.offsiteBackup.findUnique({ where: { userId } });
  if (!b) throw new UserError("No offsite backup is set up for this workspace.");
  const key = fileName(b.prefix, now);
  try {
    const body = Buffer.from(JSON.stringify(await exportWorkspace(userId, { withFiles: true })));
    await putObject(target(b), key, body);
    return view(await db.offsiteBackup.update({ where: { userId }, data: { lastRunAt: now, lastKey: key, lastBytes: body.length, lastError: "" } }));
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    await db.offsiteBackup.update({ where: { userId }, data: { lastRunAt: now, lastError: message } });
    await recordError("offsite-backup", e);
    throw new UserError(`The backup didn't upload: ${message}`);
  }
}

/**
 * For the background loop: every workspace whose last try is a day old. A
 * failed try waits its day too, so a bucket that's gone doesn't get hammered;
 * Settings and the tool show the error until it works again.
 */
export async function runDueOffsiteBackups(now = new Date()) {
  const due = await db.offsiteBackup.findMany({
    where: { OR: [{ lastRunAt: null }, { lastRunAt: { lte: new Date(now.getTime() - EVERY_MS) } }] },
    select: { userId: true },
    take: 50,
  });
  let uploaded = 0;
  let failed = 0;
  for (const { userId } of due) {
    try {
      await runOffsiteBackup(userId, now);
      uploaded++;
    } catch {
      failed++;
    }
  }
  return { uploaded, failed };
}
