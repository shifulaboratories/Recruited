import type { Stage, Tier } from "@prisma/client";
import { db } from "@/lib/db";
import { UserError } from "@/lib/data/errors";
import { slug } from "@/lib/ids";

/**
 * Saved views on Applicants: a name and the filters it stands for, kept on the
 * person's own account (User.savedViews), not the workspace's, so teammates
 * each keep their own. A display preference, so there is no tool: an
 * assistant asks list_applications for the same filters directly.
 *
 * Keyed by personId rather than userId on purpose, like the getting-started
 * checklist (onboarding.ts): it's the signed-in person's own row and holds no
 * workspace content. A view only names filters; the page still scopes what it
 * shows to the seat, so a view can't widen what anyone sees.
 */

export const VIEW_KEYS = ["q", "job", "stage", "tier", "met", "sort"] as const;
export type SavedView = { id: string; name: string; query: string };
const MAX = 12;

/** Only the filter keys the Applicants page reads, in a fixed order, so the same filters make the same query. */
export function cleanQuery(query: string | URLSearchParams): string {
  const from = typeof query === "string" ? new URLSearchParams(query.replace(/^\?/, "")) : query;
  const out = new URLSearchParams();
  for (const k of VIEW_KEYS) {
    const v = from.get(k)?.trim().slice(0, 100);
    if (v) out.set(k, v);
  }
  return out.toString();
}

function read(raw: unknown): SavedView[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is SavedView => !!v && typeof v.id === "string" && typeof v.name === "string" && typeof v.query === "string");
}

export async function listViews(personId: string) {
  const u = await db.user.findUnique({ where: { id: personId }, select: { savedViews: true } });
  return read(u?.savedViews);
}

/** Save the current filters under a name. The same name replaces its view. */
export async function saveView(personId: string, name: string, query: string) {
  const label = name.trim().slice(0, 40);
  if (!label) throw new UserError("Give the view a name.");
  const q = cleanQuery(query);
  if (!q) throw new UserError("Choose a filter first; a view of everyone is just Applicants.");
  const views = await listViews(personId);
  const same = views.find((v) => v.name.toLowerCase() === label.toLowerCase());
  const next = same ? views.map((v) => (v === same ? { ...v, name: label, query: q } : v)) : [...views, { id: slug(8), name: label, query: q }];
  if (next.length > MAX) throw new UserError(`Keep it to ${MAX} saved views; remove one first.`);
  await db.user.update({ where: { id: personId }, data: { savedViews: next } });
  return next;
}

export async function deleteView(personId: string, viewId: string) {
  const views = await listViews(personId);
  const next = views.filter((v) => v.id !== viewId);
  await db.user.update({ where: { id: personId }, data: { savedViews: next } });
  return next;
}

export type Filters = { q: string; job: string; stage: string; tier: string; met: string; sort: string };
const STAGES = ["NEW", "SCREEN", "INTERVIEW", "OFFER", "HIRED", "REJECTED"];

/**
 * The Applicants filters from a page's query string, the same on the list and
 * on an applicant's page (so J and K walk the filtered list): the filters as
 * the form shows them, the cleaned query string, and listApplications' options.
 * Anything that isn't a known value is dropped, so a hand-edited link can't
 * break a page.
 */
export function readFilters(params: Record<string, string | string[] | undefined>) {
  const pick = (k: string) => {
    const v = params[k];
    return (Array.isArray(v) ? v[0] ?? "" : v ?? "").trim().slice(0, 100);
  };
  const filters: Filters = {
    q: pick("q"),
    job: pick("job"),
    stage: STAGES.includes(pick("stage")) ? pick("stage") : "",
    tier: ["A", "B", "C"].includes(pick("tier")) ? pick("tier") : "",
    met: ["yes", "no"].includes(pick("met")) ? pick("met") : "",
    sort: pick("sort") === "newest" ? "newest" : "",
  };
  const query = cleanQuery(new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]));
  const options = {
    sort: (filters.sort === "newest" ? "newest" : "tier") as "newest" | "tier",
    jobId: filters.job || undefined,
    stage: (filters.stage || undefined) as Stage | undefined,
    tier: (filters.tier || undefined) as Tier | undefined,
    qualified: filters.met ? filters.met === "yes" : undefined,
    search: filters.q || undefined,
  };
  return { filters, query, options };
}
