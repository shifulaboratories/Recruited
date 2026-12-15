/**
 * Pay rules that sit beside a listing or an offer: where a listing likely has
 * to show a pay range, and when an offer goes outside the job's own band.
 * Warnings only. Nothing here blocks a listing or an offer, and none of it is
 * legal advice: it names the rule so the person can check it.
 *
 * Pure module: no imports, so tools/rules.test.mjs can load it.
 */

type Place = { name: string; code?: string; match: RegExp; rule: string };

/** A state or province code as people write it after a city ("Denver, CO"): capitals, on its own. Case-sensitive, so "co" in "Acme Co." doesn't count. */
const hasCode = (loc: string, code?: string) => !!code && new RegExp(`(^|[\\s,(/])(${code})($|[\\s,)/.])`).test(loc);

/**
 * Places whose laws require a pay range in a job posting (or, for the EU and
 * Ontario, before the interview, where the listing is the simplest place).
 * Checked against the job's location as written. Kept short and named so a
 * person can look the rule up; checked December 2026.
 */
const PAY_RANGE_PLACES: Place[] = [
  { name: "California", code: "CA", match: /\bcalifornia\b|san francisco|los angeles|san diego|san jose|oakland|sacramento/i, rule: "California requires a pay range in job postings (employers with 15 or more people)." },
  { name: "Colorado", code: "CO", match: /\bcolorado\b|denver|boulder/i, rule: "Colorado requires a pay range in every job posting, remote ones included." },
  { name: "Washington", code: "WA", match: /washington state|seattle|tacoma|spokane|bellevue/i, rule: "Washington requires a pay range in job postings (employers with 15 or more people)." },
  { name: "New York", code: "NY|NYC", match: /new york|brooklyn|manhattan|albany|buffalo/i, rule: "New York requires a pay range in job postings (employers with 4 or more people)." },
  { name: "Illinois", code: "IL", match: /\billinois\b|chicago/i, rule: "Illinois requires a pay range in job postings (employers with 15 or more people)." },
  { name: "Minnesota", code: "MN", match: /\bminnesota\b|minneapolis|st\.? paul/i, rule: "Minnesota requires a pay range in job postings (employers with 30 or more people)." },
  { name: "Maryland", code: "MD", match: /\bmaryland\b|baltimore/i, rule: "Maryland requires a pay range in job postings." },
  { name: "Hawaii", code: "HI", match: /\bhawaii\b|honolulu/i, rule: "Hawaii requires a pay range in job postings (employers with 50 or more people)." },
  { name: "Washington, DC", code: "DC|D\\.C\\.", match: /washington,? d\.?c\.?/i, rule: "Washington, DC requires a pay range in job postings." },
  { name: "New Jersey", code: "NJ", match: /new jersey|newark|jersey city/i, rule: "New Jersey requires a pay range in job postings (employers with 10 or more people)." },
  { name: "Vermont", code: "VT", match: /\bvermont\b|burlington/i, rule: "Vermont requires a pay range in job postings (employers with 5 or more people)." },
  { name: "Massachusetts", code: "MA", match: /\bmassachusetts\b|boston|cambridge/i, rule: "Massachusetts requires a pay range in job postings (employers with 25 or more people)." },
  { name: "Cleveland", match: /cleveland/i, rule: "Cleveland requires a pay range in job postings." },
  { name: "British Columbia", code: "BC", match: /british columbia|vancouver|victoria/i, rule: "British Columbia requires the pay or a range in publicly posted jobs." },
  { name: "Ontario", match: /\bontario\b|toronto|ottawa/i, rule: "Ontario requires the pay or a range in publicly posted jobs (employers with 25 or more people)." },
  { name: "Prince Edward Island", code: "PEI", match: /prince edward island|charlottetown/i, rule: "Prince Edward Island requires the pay or a range in job postings." },
  {
    name: "the EU",
    match:
      /\b(europe|european union|germany|france|spain|italy|netherlands|belgium|ireland|portugal|austria|poland|sweden|denmark|finland|greece|czech|romania|hungary|slovakia|slovenia|croatia|bulgaria|lithuania|latvia|estonia|luxembourg|malta|cyprus|berlin|paris|madrid|amsterdam|dublin|lisbon|vienna|warsaw|stockholm|copenhagen|helsinki|munich|barcelona|milan|rome|brussels|prague)\b/i,
    rule: "The EU's pay transparency rules require the starting pay or its range before the interview; the listing is the simplest place to give it.",
  },
];

/** A remote role open to the US is open to Colorado and Washington, whose rules follow the applicant. */
const US_REMOTE = /\b(united states|USA?|U\.S\.|us-based|anywhere in the us|north america)\b/i;
/** A location that names no place at all: "", "Remote", "Anywhere", "Worldwide (remote)". */
const namesNoPlace = (loc: string) => !loc.replace(/\b(anywhere|worldwide|global|globally|remote|remotely|fully|100%|work from home|wfh)\b/gi, "").replace(/[\s,()/.;:-]/g, "");

export type PayFacts = { location: string; workplace: string; salaryMin: number | null; salaryMax: number | null };

/**
 * Where this job's listing likely has to show a pay range, and none is set.
 * Null when a range is set or nothing matches. Says "likely": the rules have
 * size thresholds and exceptions this can't see.
 */
export function payTransparencyWarning(job: PayFacts): string | null {
  const hasRange = job.salaryMin != null && job.salaryMax != null;
  if (hasRange) return null;
  const loc = job.location ?? "";
  const hits = PAY_RANGE_PLACES.filter((p) => p.match.test(loc) || hasCode(loc, p.code));
  const remoteUs = job.workplace === "remote" && (US_REMOTE.test(loc) || (namesNoPlace(loc) && hits.length === 0));
  if (!hits.length && !remoteUs) return null;
  const missing = job.salaryMin == null && job.salaryMax == null ? "no pay range is set" : "only one end of the pay range is set";
  if (hits.length) {
    const p = hits[0];
    return `This job is in ${p.name}, and ${missing}. ${p.rule} Add salary_min and salary_max to the job before posting; this is likely required, but check the rule for your company's size.`;
  }
  return `This is a remote job that people in the US could take, and ${missing}. Colorado and Washington require a pay range in postings that residents can apply to, remote ones included. Add salary_min and salary_max, or say where the role is open if it excludes them.`;
}

/**
 * An offer outside the job's advertised band, in the same currency and
 * period. Null when it's inside, when the job has no band, or when the two
 * can't be compared (another currency or period).
 */
export function offerBandWarning(
  offer: { payAmount: number | null; payCurrency: string; payPeriod: string },
  job: { salaryMin: number | null; salaryMax: number | null; salaryCurrency: string; salaryPeriod: string },
): string | null {
  if (offer.payAmount == null) return null;
  if (job.salaryMin == null && job.salaryMax == null) return null;
  if (offer.payCurrency.toUpperCase() !== job.salaryCurrency.toUpperCase() || offer.payPeriod !== job.salaryPeriod) return null;
  const fmt = (n: number) => `${job.salaryCurrency} ${n.toLocaleString("en-US")}`;
  if (job.salaryMax != null && offer.payAmount > job.salaryMax)
    return `This offer is ${fmt(offer.payAmount - job.salaryMax)} over the top of the job's band (${fmt(job.salaryMax)} per ${job.salaryPeriod}). Check that's meant before it goes out; people already in the role may be paid inside the band.`;
  if (job.salaryMin != null && offer.payAmount < job.salaryMin)
    return `This offer is under the bottom of the job's advertised band (${fmt(job.salaryMin)} per ${job.salaryPeriod}). The listing told applicants at least that much.`;
  return null;
}
