import { db } from "@/lib/db";
import { UserError } from "@/lib/data/errors";
import { createJob, updateJob, type JobInput } from "@/lib/data/jobs";
import { setApplicationForm } from "@/lib/data/forms";
import { createListing, updateListing } from "@/lib/data/listings";
import { STARTERS, starterByKey } from "@/lib/starters";

/**
 * Open a role from a starter: the job with its description and what makes an
 * A, its application form, and draft listings for the careers page and the
 * starter's usual boards. What the person gave (title, pay, place) wins over
 * the starter's. Nothing goes live, and the description says pay and hours are
 * to be set until someone sets them; pay given here is written in, so the
 * description never says "to be set" beside a range the page shows.
 */
export async function createFromStarter(userId: string, key: string, input: JobInput = {}) {
  const s = starterByKey(key);
  if (!s) throw new UserError(`starter is one of ${STARTERS.map((x) => x.key).join(", ")}.`);
  const pay = input.salaryMin != null || input.salaryMax != null;
  const job = await createJob(userId, {
    employmentType: s.employmentType,
    workplace: s.workplace,
    description: pay ? s.description.replace(TO_BE_SET, `\n## Pay and hours\n\nPay: ${payLine(input)}.\n\nHours: to be set.`) : s.description,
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

/**
 * The setup wizard's last step (/start): a starter role, live on its own
 * careers-page apply link, in one go, for someone who hasn't connected Claude.
 * Pay and hours are what the person typed, never a guess: given, they replace
 * the starter's "Pay and hours: to be set" section; not given, the section is
 * left out of the description, so a live page never says "to be set".
 * The job opens, the careers listing goes live (which needs a company name),
 * and the board listings stay drafts to paste where they belong.
 */
export async function launchRole(
  userId: string,
  input: JobInput & { starter: string; hours?: string; boards?: string[]; companyName?: string },
) {
  const s = starterByKey(input.starter);
  if (!s) throw new UserError(`starter is one of ${STARTERS.map((x) => x.key).join(", ")}.`);
  if (input.companyName?.trim()) await db.user.update({ where: { id: userId }, data: { companyName: input.companyName.trim().slice(0, 120) } });
  const pay = input.salaryMin != null || input.salaryMax != null;
  const hours = input.hours?.trim().slice(0, 200) ?? "";
  const lines = [
    pay ? `Pay: ${payLine(input)}.` : "",
    hours ? `Hours: ${hours.replace(/\.$/, "")}.` : "",
  ].filter(Boolean);
  const description = s.description.replace(TO_BE_SET, lines.length ? `\n## Pay and hours\n\n${lines.join("\n\n")}` : "");
  const boards = (input.boards ?? s.boards).filter((b, i, all) => b !== "careers" && all.indexOf(b) === i);
  const job: JobInput = {
    title: input.title,
    employmentType: input.employmentType,
    workplace: input.workplace,
    location: input.location,
    salaryMin: input.salaryMin,
    salaryMax: input.salaryMax,
    salaryCurrency: input.salaryCurrency,
    salaryPeriod: input.salaryPeriod,
  };
  const made = await createFromStarter(userId, s.key, { ...job, description });
  try {
    // The starter made drafts for its own boards; keep the ones picked, add the rest.
    for (const l of made.listings) if (l.board !== "careers" && !boards.includes(l.board)) await db.listing.delete({ where: { id: l.id } });
    for (const b of boards) if (!made.listings.some((l) => l.board === b)) await createListing(userId, { jobId: made.job.id, board: b, title: made.job.title, body: made.job.description, status: "DRAFT" });
    const careers = made.listings.find((l) => l.board === "careers")!;
    await updateListing(userId, careers.id, { status: "LIVE" });
    await updateJob(userId, made.job.id, { status: "OPEN" });
  } catch (e) {
    await db.job.delete({ where: { id: made.job.id } });
    throw e;
  }
  const listings = await db.listing.findMany({ where: { userId, jobId: made.job.id }, select: { id: true, board: true, slug: true, status: true }, orderBy: { createdAt: "asc" } });
  return { job: { id: made.job.id, title: made.job.title }, listings };
}

/** The starters' closing section, until pay or hours are known. */
const TO_BE_SET = /\n## Pay and hours\n\nTo be set\.\s*$/;

function payLine(j: JobInput) {
  const n = (v: number) => v.toLocaleString("en-US");
  const range = j.salaryMin != null && j.salaryMax != null ? `${n(j.salaryMin)} to ${n(j.salaryMax)}` : n((j.salaryMin ?? j.salaryMax)!);
  // The same default period as createJob, so the sentence and the job's own pay agree.
  return `${(j.salaryCurrency ?? "USD").trim().toUpperCase()} ${range} per ${j.salaryPeriod ?? "year"}`;
}
