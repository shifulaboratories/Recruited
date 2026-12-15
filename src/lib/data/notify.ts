import { createHmac } from "node:crypto";
import dns from "node:dns";
import net from "node:net";
import { db } from "@/lib/db";
import { notFound, UserError } from "@/lib/data/errors";
import { recordError } from "@/lib/data/system";
import { publicAddress } from "@/lib/data/settings";
import { pushATier } from "@/lib/data/push";
import { secret } from "@/lib/ids";

/**
 * Webhooks out: telling Slack, or any URL that takes JSON, what just happened
 * in a workspace. Owner-only to set up (they're the workspace's settings).
 *
 * What leaves: the event, the applicant's name, the job, the stage or tier, and
 * a link into the app, which needs a sign-in. Never an email, a phone number,
 * an answer, a note or a file: whoever reads the channel follows the link.
 *
 * Delivery is fire-and-forget with a five-second timeout, after the change is
 * saved, so a slow endpoint never slows a move or an application. Each hook
 * keeps its last status. Only https, and only to a public address, checked
 * when it's saved and again at each delivery (after DNS), so a workspace on a
 * shared instance can't use it to reach the instance's own network.
 */

export const EVENTS = ["applied", "a_tier", "stage", "hired", "booked"] as const;
export type NotifyEvent = (typeof EVENTS)[number];
export const EVENT_LABEL: Record<NotifyEvent, string> = {
  applied: "Someone applies",
  a_tier: "Someone lands in A tier (decided, or proposed by Claude)",
  stage: "Someone moves stage",
  hired: "Someone is hired",
  booked: "An applicant picks an interview time",
};
export const KINDS = ["slack", "json"] as const;
export const MAX_WEBHOOKS = 10;

const view = (w: { id: string; url: string; kind: string; events: string[]; secret: string; lastAt: Date | null; lastStatus: number | null; lastError: string }) => ({
  id: w.id,
  url: w.url,
  kind: w.kind,
  events: w.events,
  /** For kind json: the key that signs each body (X-Recruited-Signature: sha256=HMAC of the body). */
  secret: w.kind === "json" ? w.secret : undefined,
  lastAt: w.lastAt,
  lastStatus: w.lastStatus,
  lastError: w.lastError,
});

export async function listWebhooks(userId: string) {
  return (await db.webhook.findMany({ where: { userId }, orderBy: { createdAt: "asc" } })).map(view);
}

// ---------------------------------------------------------------------------
// Where a hook may point
// ---------------------------------------------------------------------------

/** True for an address that isn't on the public internet: loopback, private, link-local, carrier NAT, unique local. */
export function isPrivateAddress(ip: string) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x === "::" || x === "::1") return true;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x);
  }
  return true;
}

/** The URL's shape: https, a host name or public address, no credentials in it. */
export function checkUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new UserError("That isn't a URL. A Slack one starts https://hooks.slack.com/services/.");
  }
  if (u.protocol !== "https:") throw new UserError("A webhook URL has to start with https://.");
  if (u.username || u.password) throw new UserError("Put no user name or password in the URL; a JSON hook is signed with its secret instead.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || (net.isIP(host) && isPrivateAddress(host)))
    throw new UserError("A webhook has to point at a public address, not this server's own network.");
  return u.toString();
}

async function resolvesPublic(url: string) {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) return !isPrivateAddress(host);
  const all = await dns.promises.lookup(host, { all: true });
  return all.length > 0 && all.every((r) => !isPrivateAddress(r.address));
}

// ---------------------------------------------------------------------------
// Setting them up
// ---------------------------------------------------------------------------

function checkEvents(events: string[] | undefined) {
  const list = Array.from(new Set((events ?? []).map((e) => e.trim()).filter(Boolean)));
  const bad = list.find((e) => !(EVENTS as readonly string[]).includes(e));
  if (bad) throw new UserError(`"${bad}" isn't an event. They are: ${EVENTS.join(", ")}.`);
  if (!list.length) throw new UserError(`Pick at least one event: ${EVENTS.join(", ")}.`);
  return list;
}

export async function addWebhook(userId: string, input: { url: string; kind?: string; events?: string[] }) {
  const url = checkUrl(input.url);
  const kind = input.kind ?? (new URL(url).hostname === "hooks.slack.com" ? "slack" : "json");
  if (!(KINDS as readonly string[]).includes(kind)) throw new UserError(`kind is ${KINDS.join(" or ")}.`);
  const events = checkEvents(input.events ?? ["applied", "a_tier", "hired"]);
  if ((await db.webhook.count({ where: { userId } })) >= MAX_WEBHOOKS) throw new UserError(`A workspace has at most ${MAX_WEBHOOKS} webhooks.`);
  return view(await db.webhook.create({ data: { userId, url, kind, events, secret: secret("whsec") } }));
}

export async function updateWebhook(userId: string, id: string, input: { events?: string[] }) {
  const w = await db.webhook.findFirst({ where: { id, userId } });
  if (!w) notFound("webhook");
  return view(await db.webhook.update({ where: { id: w.id }, data: { events: checkEvents(input.events) } }));
}

export async function removeWebhook(userId: string, id: string) {
  const w = await db.webhook.findFirst({ where: { id, userId } });
  if (!w) notFound("webhook");
  await db.webhook.delete({ where: { id: w.id } });
}

// ---------------------------------------------------------------------------
// Delivering
// ---------------------------------------------------------------------------

/** skipIf leaves out hooks that also take that event, so a hire isn't two lines in one channel. */
export type NotifyInput = { event: NotifyEvent; applicationIds: string[]; detail?: string; skipIf?: NotifyEvent };

const pending = new Set<Promise<unknown>>();

/** Wait for deliveries in flight. The probe uses it; the app never needs to. */
export async function flushNotifications() {
  while (pending.size) await Promise.allSettled([...pending]);
}

/**
 * Tell the workspace's hooks about an event. Returns at once; delivery runs
 * after, and never throws into the caller.
 */
export function notify(userId: string, input: NotifyInput) {
  // A tier also buzzes the devices that turned alerts on (data/push.ts).
  if (input.event === "a_tier") pushATier(userId, input.applicationIds);
  const p = deliverAll(userId, input).catch((e) => recordError("webhook", e));
  pending.add(p);
  void p.finally(() => pending.delete(p));
}

/** After stage moves are saved: "hired" for moves to HIRED, "stage" for every move (a hook taking both hears a hire once). */
export function notifyMoves(userId: string, moves: { id: string; from: string; to: string }[]) {
  const real = moves.filter((m) => m.from !== m.to);
  const hired = real.filter((m) => m.to === "HIRED").map((m) => m.id);
  const other = real.filter((m) => m.to !== "HIRED").map((m) => m.id);
  if (hired.length) {
    notify(userId, { event: "hired", applicationIds: hired });
    notify(userId, { event: "stage", applicationIds: hired, skipIf: "hired" });
  }
  if (other.length) notify(userId, { event: "stage", applicationIds: other });
}

const STAGE: Record<string, string> = { NEW: "New", SCREEN: "Screening", INTERVIEW: "Interview", OFFER: "Offer", HIRED: "Hired", REJECTED: "Rejected" };

function line(event: NotifyEvent, a: { name: string; job: string; stage: string; tier: string | null; proposed: string | null }, detail?: string) {
  switch (event) {
    case "applied":
      return `${a.name} applied for ${a.job}.`;
    case "a_tier":
      return a.tier === "A" ? `${a.name} is A tier for ${a.job}.` : `Claude proposes A tier for ${a.name} (${a.job}).`;
    case "stage":
      return `${a.name} moved to ${STAGE[a.stage] ?? a.stage} for ${a.job}.`;
    case "hired":
      return `${a.name} was hired for ${a.job}.`;
    case "booked":
      return `${a.name} picked an interview time for ${a.job}${detail ? `: ${detail}` : ""}.`;
  }
}

async function deliverAll(userId: string, input: NotifyInput) {
  const hooks = await db.webhook.findMany({
    where: { userId, events: { has: input.event }, ...(input.skipIf ? { NOT: { events: { has: input.skipIf } } } : {}) },
  });
  if (!hooks.length || !input.applicationIds.length) return;
  const apps = await db.application.findMany({
    where: { id: { in: input.applicationIds.slice(0, 50) }, userId, archivedAt: null, job: { archivedAt: null } },
    select: { id: true, stage: true, tier: true, proposedTier: true, candidate: { select: { name: true } }, job: { select: { id: true, title: true } } },
  });
  if (!apps.length) return;
  const site = (await publicAddress()) ?? (await db.mailbox.findUnique({ where: { userId }, select: { siteUrl: true } }))?.siteUrl ?? "";
  const rows = apps.map((a) => {
    const facts = { name: a.candidate.name, job: a.job.title, stage: a.stage, tier: a.tier, proposed: a.proposedTier };
    return {
      text: line(input.event, facts, input.detail),
      application: { id: a.id, candidate: a.candidate.name, job: { id: a.job.id, title: a.job.title }, stage: a.stage, tier: a.tier ?? a.proposedTier, url: site ? `${site}/applications/${a.id}` : null },
    };
  });
  for (const h of hooks) {
    const body =
      h.kind === "slack"
        ? JSON.stringify({ text: rows.map((r) => (r.application.url ? `${r.text} <${r.application.url}|Open>` : r.text)).join("\n") })
        : JSON.stringify({ event: input.event, at: new Date().toISOString(), items: rows.map((r) => ({ text: r.text, ...r.application })) });
    await send(h, body);
  }
}

/** One POST, signed when it's JSON. Records the outcome on the hook. */
export async function send(h: { id: string; url: string; kind: string; secret: string }, body: string) {
  let status = 0;
  let error = "";
  try {
    if (!(await resolvesPublic(h.url))) throw new Error("the host resolves to a private address, so nothing was sent");
    const headers: Record<string, string> = { "content-type": "application/json", "user-agent": "Recruited-Webhook" };
    if (h.kind === "json") headers["x-recruited-signature"] = `sha256=${createHmac("sha256", h.secret).update(body).digest("hex")}`;
    const r = await fetch(h.url, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(5000) });
    status = r.status;
    if (!r.ok) error = `It answered ${r.status}.`;
  } catch (e) {
    error = (e as Error).message.slice(0, 200);
  }
  await db.webhook.update({ where: { id: h.id }, data: { lastAt: new Date(), lastStatus: status, lastError: error } });
  return { status, error };
}

/** Send a test line to one hook, now, and say what happened. */
export async function testWebhook(userId: string, id: string) {
  const h = await db.webhook.findFirst({ where: { id, userId } });
  if (!h) notFound("webhook");
  const text = "A test from Recruited: this hook is connected.";
  const body = h.kind === "slack" ? JSON.stringify({ text }) : JSON.stringify({ event: "test", at: new Date().toISOString(), items: [{ text }] });
  const r = await send(h, body);
  return { ok: r.status >= 200 && r.status < 300, ...r };
}
