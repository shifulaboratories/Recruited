import type { ListingStatus, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { LANGUAGES } from "@/lib/apply-i18n";
import { notFound, UserError } from "@/lib/data/errors";
import { bestListing, nextListingTest } from "@/lib/listing-score";
import { requireJob } from "@/lib/data/jobs";
import { BOARD_KEYS, boardByKey, renderListing } from "@/lib/boards";
import { retentionByListing } from "@/lib/data/checkins";
import { payTransparencyWarning } from "@/lib/pay";
import { slug } from "@/lib/ids";

/**
 * Listings: one version of a job on one board. Each has its own apply link,
 * /apply/<slug>, which is how every application knows the listing that brought
 * it. Two listings of one job on one board (variant A and B) are a split test,
 * and `listingReport` is what compares them.
 */

export const LISTING_STATUSES: ListingStatus[] = ["DRAFT", "LIVE", "PAUSED", "CLOSED"];

export function applyPath(listingSlug: string) {
  return `/apply/${listingSlug}`;
}

export async function createListing(
  userId: string,
  input: { jobId: string; board: string; title: string; body: string; variant?: string; status?: ListingStatus; language?: string },
) {
  const job = await requireJob(userId, input.jobId);
  if (!boardByKey(input.board)) throw new UserError(`board is one of ${BOARD_KEYS.join(", ")}.`);
  if (!input.title.trim()) throw new UserError("A listing needs a title.");
  let variant = input.variant?.trim().toUpperCase();
  if (!variant) {
    const taken = await db.listing.findMany({ where: { userId, jobId: job.id, board: input.board }, select: { variant: true } });
    const used = new Set(taken.map((t) => t.variant));
    variant = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").find((l) => !used.has(l));
    if (!variant) throw new UserError("This job already has 26 listings on that board.");
  }
  checkLanguage(input.language);
  if (input.status === "LIVE") await requireCompanyName(userId);
  const clash = await db.listing.findFirst({ where: { userId, jobId: job.id, board: input.board, variant } });
  if (clash) throw new UserError(`Variant ${variant} on ${input.board} already exists for this job (listing ${clash.id}). Update it, or leave variant out to get the next free letter.`);
  return db.listing.create({
    data: {
      userId,
      jobId: job.id,
      board: input.board,
      variant,
      title: input.title.trim(),
      body: input.body,
      slug: slug(),
      language: input.language ?? "en",
      status: input.status ?? "DRAFT",
      postedAt: input.status === "LIVE" ? new Date() : null,
    },
  });
}

function checkLanguage(language: string | undefined) {
  if (language !== undefined && !(LANGUAGES as readonly string[]).includes(language))
    throw new UserError(`language is one of ${LANGUAGES.join(", ")} (English, Spanish, Filipino).`);
}

/**
 * A listing goes LIVE only once the company has a name: the apply page leads
 * with it, and without one it showed a monogram of the title and "Hiring now".
 */
async function requireCompanyName(userId: string) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { companyName: true } });
  if (!u?.companyName.trim())
    throw new UserError("Set the company name before a listing goes live: the apply page leads with it. Ask the person for it, then call update_company, or set it in Settings, Company.");
}

export async function requireListing(userId: string, listingId: string) {
  const l = await db.listing.findFirst({ where: { id: listingId, userId, job: { archivedAt: null } } });
  if (!l) notFound("listing");
  return l;
}

/** Changes only the fields given. Going LIVE the first time stamps postedAt. */
export async function updateListing(
  userId: string,
  listingId: string,
  input: { title?: string; body?: string; status?: ListingStatus; externalUrl?: string; spendCents?: number; language?: string },
) {
  const l = await requireListing(userId, listingId);
  checkLanguage(input.language);
  if (input.title !== undefined && !input.title.trim()) throw new UserError("A listing needs a title.");
  if (input.spendCents !== undefined && input.spendCents < 0) throw new UserError("spend can't be negative.");
  if (input.externalUrl && !/^https?:\/\//.test(input.externalUrl)) throw new UserError("externalUrl must start with http.");
  if (input.status === "LIVE" && l.status !== "LIVE") await requireCompanyName(userId);
  const data: Prisma.ListingUpdateInput = {};
  for (const [k, v] of Object.entries(input)) if (v !== undefined) (data as Record<string, unknown>)[k] = v;
  if (input.status === "LIVE" && !l.postedAt) data.postedAt = new Date();
  return db.listing.update({ where: { id: l.id }, data });
}

/** A listing plus what to paste into the board, with the apply link built in. */
export async function getListing(userId: string, listingId: string, baseUrl: string) {
  const l = await requireListing(userId, listingId);
  const url = `${baseUrl}${applyPath(l.slug)}`;
  const rendered = renderListing(l.board, l.title, l.body, url);
  // Where the law likely wants a pay range in the posting and the job has none.
  const job = await db.job.findFirst({ where: { id: l.jobId, userId }, select: { location: true, workplace: true, salaryMin: true, salaryMax: true } });
  const pay = job ? payTransparencyWarning(job) : null;
  if (pay) rendered.warnings.push(pay);
  return { ...l, applyUrl: url, rendered };
}

/**
 * Every listing of a job side by side: applicants, how many met the
 * must-haves, their tiers, how far they got, and what each cost. Tiers count
 * the person's decision where there is one and the assistant's proposal where
 * not; `proposalsOnly` says how many of the count are still proposals. This is the split-test
 * view: the listing with more applicants is often not the one that brought the
 * people worth hiring.
 */
export async function listingReport(userId: string, jobId: string) {
  const job = await requireJob(userId, jobId);
  const listings = await db.listing.findMany({
    where: { userId, jobId: job.id },
    orderBy: [{ board: "asc" }, { variant: "asc" }],
    include: { applications: { where: { archivedAt: null }, select: { stage: true, qualified: true, tier: true, proposedTier: true } } },
  });
  const [unattributed, retention] = await Promise.all([
    db.application.count({ where: { userId, jobId: job.id, listingId: null, archivedAt: null } }),
    retentionByListing(userId, job.id),
  ]);
  const rows = listings.map((l) => {
    const apps = l.applications;
    const qualified = apps.filter((a) => a.qualified === true).length;
    const advanced = apps.filter((a) => ["INTERVIEW", "OFFER", "HIRED"].includes(a.stage)).length;
    const hired = apps.filter((a) => a.stage === "HIRED").length;
    const tiers = { A: 0, B: 0, C: 0, unranked: 0, proposalsOnly: 0 };
    for (const a of apps) {
      const t = a.tier ?? a.proposedTier;
      if (t) tiers[t]++;
      else tiers.unranked++;
      if (!a.tier && a.proposedTier) tiers.proposalsOnly++;
    }
    const spend = l.spendCents / 100;
    return {
      listingId: l.id,
      board: l.board,
      variant: l.variant,
      title: l.title,
      status: l.status,
      applicants: apps.length,
      qualified,
      reachedInterview: advanced,
      hired,
      spend,
      costPerApplicant: apps.length && spend ? Math.round((spend / apps.length) * 100) / 100 : null,
      costPerQualified: qualified && spend ? Math.round((spend / qualified) * 100) / 100 : null,
      tiers,
      costPerATier: tiers.A && spend ? Math.round((spend / tiers.A) * 100) / 100 : null,
      aTierPerHundred: spend ? Math.round((tiers.A / spend) * 100 * 100) / 100 : null,
      /** Of the hires: how many have a check-in, how many left, how many were still there at 90 days. */
      retention: retention.get(l.id) ?? { hires: 0, checkedIn: 0, left: 0, stayed90: 0 },
    };
  });
  const best = bestListing(rows);
  // Who on the team brought people in through their referral link, across every listing.
  const referred = await db.application.findMany({
    where: { userId, jobId: job.id, archivedAt: null, referredById: { not: null } },
    select: { referredById: true, stage: true, tier: true, proposedTier: true },
  });
  const people = new Map((await db.user.findMany({ where: { id: { in: [...new Set(referred.map((r) => r.referredById!))] } }, select: { id: true, name: true, email: true } })).map((u) => [u.id, u.name || u.email]));
  const byPerson = new Map<string, { name: string; applicants: number; aTier: number; hired: number }>();
  for (const r of referred) {
    const row = byPerson.get(r.referredById!) ?? { name: people.get(r.referredById!) ?? "A former teammate", applicants: 0, aTier: 0, hired: 0 };
    row.applicants++;
    if ((r.tier ?? r.proposedTier) === "A") row.aTier++;
    if (r.stage === "HIRED") row.hired++;
    byPerson.set(r.referredById!, row);
  }
  const referrals = [...byPerson.values()].sort((a, b) => b.applicants - a.applicants);
  return { jobId: job.id, title: job.title, currency: job.salaryCurrency, listings: rows, unattributed, referrals, best, nextTest: nextListingTest(rows, best) };
}
