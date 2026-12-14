import { db } from "@/lib/db";
import { notFound } from "@/lib/data/errors";

/**
 * Files applicants attached. Every read names its columns, and only
 * `readUpload` and `readUploadRange` touch `data` (see the Upload model's comment). Uploads have no
 * archivedAt of their own, so each read spells the archive filter through the
 * application and the job.
 */

const visible = (userId: string) => ({
  userId,
  answer: { submission: { application: { archivedAt: null, job: { archivedAt: null } } } },
});

export async function uploadMeta(userId: string, uploadId: string) {
  const u = await db.upload.findFirst({
    where: { id: uploadId, ...visible(userId) },
    select: { id: true, filename: true, mimeType: true, size: true, answer: { select: { label: true, submission: { select: { applicationId: true } } } } },
  });
  if (!u) notFound("file");
  return { id: u.id, filename: u.filename, mimeType: u.mimeType, size: u.size, question: u.answer.label, applicationId: u.answer.submission.applicationId };
}

/** The one read that loads the bytes. */
export async function readUpload(userId: string, uploadId: string) {
  const u = await db.upload.findFirst({
    where: { id: uploadId, ...visible(userId) },
    select: { id: true, filename: true, mimeType: true, size: true, data: true },
  });
  if (!u) notFound("file");
  return u;
}

/**
 * Part of a file's bytes, for a player asking for a range: a video's seek, or
 * the tail a WebM needs for its duration. Postgres cuts the slice, so a seek in
 * a 40 MB answer moves the bytes asked for, not the whole file. `end` is
 * inclusive, as in a Range header, and clamped to the file.
 */
export async function readUploadRange(userId: string, uploadId: string, start: number, end: number) {
  const u = await db.upload.findFirst({ where: { id: uploadId, ...visible(userId) }, select: { id: true, mimeType: true, size: true } });
  if (!u) notFound("file");
  const last = Math.min(end, u.size - 1);
  const length = Math.max(0, last - start + 1);
  // userId again in the raw read, so it can't return another workspace's bytes whatever the line above did.
  const rows = await db.$queryRaw<{ part: Uint8Array }[]>`
    SELECT substring("data" from ${start + 1}::int for ${length}::int) AS part FROM "Upload" WHERE "id" = ${u.id} AND "userId" = ${userId}`;
  if (!rows[0]) notFound("file");
  return { mimeType: u.mimeType, size: u.size, start, end: last, bytes: new Uint8Array(rows[0].part) };
}

export function filePath(uploadId: string) {
  return `/files/${uploadId}`;
}
