import { db } from "@/lib/db";
import { UserError } from "@/lib/data/errors";
import { createJob, type JobInput } from "@/lib/data/jobs";
import { setApplicationForm } from "@/lib/data/forms";
import { createListing } from "@/lib/data/listings";
import { STARTERS, starterByKey } from "@/lib/starters";

/**
 * Open a role from a starter: the job with its description and what makes an
 * A, its application form, and draft listings for the careers page and the
 * starter's usual boards. What the person gave (title, pay, place) wins over
 * the starter's. Nothing goes live, and the description says pay and hours are
 * to be set until someone sets them.
 */
export async function createFromStarter(userId: string, key: string, input: JobInput = {}) {
  const s = starterByKey(key);
  if (!s) throw new UserError(`starter is one of ${STARTERS.map((x) => x.key).join(", ")}.`);
  const job = await createJob(userId, {
    employmentType: s.employmentType,
    workplace: s.workplace,
    description: s.description,
    rubric: s.rubric,
    ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== "")),
    title: input.title?.trim() || s.title,
  });
  try {
    await setApplicationForm(userId, job.id, s.questions);
    for (const board of ["careers", ...s.boards]) await createListing(userId, { jobId: job.id, board, title: job.title, body: job.description, status: "DRAFT" });
  } catch (e) {
    // All or nothing: a half-made role is worse than none.
    await db.job.delete({ where: { id: job.id } });
    throw e;
  }
  const listings = await db.listing.findMany({ where: { userId, jobId: job.id }, select: { id: true, board: true, variant: true }, orderBy: { createdAt: "asc" } });
  return { job, listings, questions: s.questions.length };
}
