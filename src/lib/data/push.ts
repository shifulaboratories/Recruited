import { db } from "@/lib/db";
import { UserError } from "@/lib/data/errors";
import { recordError } from "@/lib/data/system";
import { publicAddress } from "@/lib/data/settings";
import { reaches, seatFor } from "@/lib/data/team";
import { encryptPayload, newVapidKeys, vapidAuthorization, vapidPublicFromJwk } from "@/lib/webpush";

/**
 * Alerts on a phone or a desktop when someone lands in A tier, through the
 * browser's own push service (Web Push, src/lib/webpush.ts). Installing
 * Recruited from the browser and turning alerts on in Settings, Account is the
 * whole setup: the instance makes its own VAPID keys the first time, kept in
 * the Setting table like every other instance secret (invariant 6: no new
 * environment variable).
 *
 * A subscription is the person's own and belongs to a device, so it has no
 * tool: an assistant can't press a browser's Allow. What it hears is filtered
 * by the person's seat when an alert goes out, so a hiring manager's phone
 * only ever buzzes for their own jobs.
 */

const KEY = "push.vapid";

async function vapid() {
  const row = await db.setting.findUnique({ where: { key: KEY } });
  if (row) return row.value;
  const made = newVapidKeys().privateJwk;
  // Two first alerts at once: whoever writes first wins, and both read that one.
  await db.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: made }, update: {} });
  return (await db.setting.findUniqueOrThrow({ where: { key: KEY } })).value;
}

/** What a browser passes to pushManager.subscribe as applicationServerKey. Safe to show; it's the public half. */
export async function pushPublicKey() {
  return vapidPublicFromJwk(await vapid());
}

/** Chrome and Edge (FCM), Firefox (Mozilla autopush), Safari (Apple), Edge on Windows (WNS). */
export const PUSH_HOSTS = ["fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"];

export type PushInput = { endpoint: string; keys: { p256dh: string; auth: string }; label?: string };

/** Turn alerts on for this device. userId is the workspace; personId who's signed in. */
export async function subscribePush(userId: string, personId: string, sub: PushInput) {
  let url: URL;
  try {
    url = new URL(sub.endpoint);
  } catch {
    throw new UserError("That isn't a push address.");
  }
  // Only the browsers' own push services: the server posts to this address, so it must never be one inside the network.
  if (url.protocol !== "https:" || !PUSH_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`))) throw new UserError("That isn't a browser's push service.");
  if (!/^[A-Za-z0-9_-]{80,100}$/.test(sub.keys?.p256dh ?? "") || !/^[A-Za-z0-9_-]{16,32}$/.test(sub.keys?.auth ?? "")) throw new UserError("Those push keys don't look right.");
  const data = { personId, workspaceId: userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth, label: (sub.label ?? "").slice(0, 80) };
  await db.pushSubscription.upsert({ where: { endpoint: sub.endpoint }, create: { endpoint: sub.endpoint, ...data }, update: data });
  return pushStatus(personId);
}

/** Turn alerts off for one device (by its address), or every device of this person when endpoint is left out. */
export async function unsubscribePush(personId: string, endpoint?: string) {
  await db.pushSubscription.deleteMany({ where: { personId, ...(endpoint ? { endpoint } : {}) } });
  return pushStatus(personId);
}

/** This person's devices with alerts on. */
export async function pushStatus(personId: string) {
  const devices = await db.pushSubscription.findMany({ where: { personId }, orderBy: { createdAt: "asc" }, select: { id: true, label: true, createdAt: true, lastSentAt: true, endpoint: true } });
  return { devices };
}

const pending = new Set<Promise<unknown>>();

/** Wait for alerts in flight. The probe uses it. */
export async function flushPush() {
  while (pending.size) await Promise.allSettled([...pending]);
}

/**
 * Someone landed in A tier (decided, or proposed by Claude): tell every device
 * in the workspace whose person reaches the job. Returns at once and never
 * throws into the caller, like webhooks.
 */
export function pushATier(userId: string, applicationIds: string[]) {
  const p = sendATier(userId, applicationIds).catch((e) => recordError("push", e));
  pending.add(p);
  void p.finally(() => pending.delete(p));
}

/** Who'd be told, and what: the rows an alert goes to, filtered by each person's seat. Exported for the probe. */
export async function aTierAlerts(userId: string, applicationIds: string[]) {
  const [subs, apps] = await Promise.all([
    db.pushSubscription.findMany({ where: { workspaceId: userId } }),
    db.application.findMany({
      where: { id: { in: applicationIds.slice(0, 20) }, userId, archivedAt: null, job: { archivedAt: null } },
      select: { id: true, tier: true, candidate: { select: { name: true } }, job: { select: { title: true } } },
    }),
  ]);
  if (!subs.length || !apps.length) return [];
  const out: { sub: (typeof subs)[number]; title: string; body: string; url: string }[] = [];
  const seats = new Map<string, Awaited<ReturnType<typeof seatFor>>>();
  for (const sub of subs) {
    const seat = seats.get(sub.personId) ?? (await seatFor({ id: sub.personId }));
    seats.set(sub.personId, seat);
    // Someone who left the team keeps no alerts from it.
    if (seat.userId !== userId) continue;
    // An interviewer never sees anyone's tier, so an alert that says it would tell them.
    if (seat.role === "INTERVIEWER") continue;
    for (const a of apps) {
      if (!(await reaches(seat, { applicationId: a.id }))) continue;
      out.push({
        sub,
        title: a.tier === "A" ? `${a.candidate.name} is A tier` : `Claude proposes A tier for ${a.candidate.name}`,
        body: `${a.job.title}. Worth a call this week.`,
        url: `/applications/${a.id}`,
      });
    }
  }
  return out;
}

async function sendATier(userId: string, applicationIds: string[]) {
  const alerts = await aTierAlerts(userId, applicationIds);
  if (!alerts.length) return;
  const [jwk, site] = await Promise.all([vapid(), publicAddress()]);
  // The push services ask for a way to reach whoever sends; the instance's own address is that.
  const subject = site && site.startsWith("https://") ? site : "https://recruited.tools";
  for (const a of alerts) {
    const body = encryptPayload(a.sub, JSON.stringify({ title: a.title, body: a.body, url: a.url, tag: a.url }));
    const res = await fetch(a.sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: vapidAuthorization(a.sub.endpoint, jwk, subject),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(24 * 3600),
        Urgency: "high",
      },
      body,
      signal: AbortSignal.timeout(10_000),
    }).catch((e) => e as Error);
    if (res instanceof Error) {
      await recordError("push", res);
      continue;
    }
    // 404 and 410: the browser unsubscribed or the subscription expired. Forget it.
    if (res.status === 404 || res.status === 410) await db.pushSubscription.deleteMany({ where: { id: a.sub.id } });
    else if (res.ok) await db.pushSubscription.update({ where: { id: a.sub.id }, data: { lastSentAt: new Date() } });
    else await recordError("push", new Error(`push service answered ${res.status}`));
  }
}
