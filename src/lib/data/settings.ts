import { db } from "@/lib/db";
import { UserError } from "@/lib/data/errors";
import { rememberSleepWhenIdle } from "@/lib/idle";

/**
 * Instance settings. Instance-level, not content: a setting configures the
 * server, so these take the caller's userId only to check they own the
 * instance, never to scope a read. A secret is written here and never read
 * back out to a person or a tool.
 */

const TURNSTILE_SITE = "turnstile.siteKey";
const TURNSTILE_SECRET = "turnstile.secretKey";

async function requireOwner(userId: string) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (u?.role !== "OWNER") throw new UserError("Only the instance's owner can change this setting.");
}

/** The Turnstile keys, or null when the spam check is off. Server-side only: it holds the secret. */
export async function turnstileKeys(): Promise<{ siteKey: string; secretKey: string } | null> {
  const rows = await db.setting.findMany({ where: { key: { in: [TURNSTILE_SITE, TURNSTILE_SECRET] } } });
  const siteKey = rows.find((r) => r.key === TURNSTILE_SITE)?.value ?? "";
  const secretKey = rows.find((r) => r.key === TURNSTILE_SECRET)?.value ?? "";
  return siteKey && secretKey ? { siteKey, secretKey } : null;
}

/** What a public page needs to show the widget: the site key, which is public by design. */
export async function turnstileSiteKey() {
  return (await turnstileKeys())?.siteKey ?? null;
}

/** Whether the check is on, without the secret. */
export async function spamCheckStatus() {
  const keys = await turnstileKeys();
  return { on: !!keys, siteKey: keys?.siteKey ?? null };
}

/**
 * Turn Cloudflare Turnstile on with both keys, or off with two empty strings.
 * Owner only. Returns the status, never the secret.
 */
export async function setTurnstile(userId: string, input: { siteKey: string; secretKey: string }) {
  await requireOwner(userId);
  const siteKey = input.siteKey.trim();
  const secretKey = input.secretKey.trim();
  if (!siteKey && !secretKey) {
    await db.setting.deleteMany({ where: { key: { in: [TURNSTILE_SITE, TURNSTILE_SECRET] } } });
    return spamCheckStatus();
  }
  if (!siteKey || !secretKey) throw new UserError("Turnstile needs both keys: the site key and the secret key, from the same widget in Cloudflare.");
  if (!/^[\w-]{10,100}$/.test(siteKey) || !/^[\w-]{10,100}$/.test(secretKey))
    throw new UserError("Those don't look like Turnstile keys. Copy them from Cloudflare, Turnstile, your widget's settings.");
  await db.$transaction([
    db.setting.upsert({ where: { key: TURNSTILE_SITE }, create: { key: TURNSTILE_SITE, value: siteKey }, update: { value: siteKey } }),
    db.setting.upsert({ where: { key: TURNSTILE_SECRET }, create: { key: TURNSTILE_SECRET, value: secretKey }, update: { value: secretKey } }),
  ]);
  return spamCheckStatus();
}

// ---------------------------------------------------------------------------
// The public address: where applicants reach this instance. Every link that
// leaves the app (apply, screening, status, booking, scorecard, careers,
// receipts, the MCP URL) is built from it, and only from the request's Host
// when it's unset. Asked at setup; editable in Settings and by update_company.
// Stored here rather than as an env var: it's something the app can ask for.
// ---------------------------------------------------------------------------

const PUBLIC_URL = "instance.publicUrl";

/** The address applicants use, as an origin with no trailing slash, or null when it isn't set. */
export async function publicAddress(): Promise<string | null> {
  return (await db.setting.findUnique({ where: { key: PUBLIC_URL } }))?.value || null;
}

/** An address as typed ("hire.acme.com", "https://hire.acme.com/jobs") reduced to its origin, or a UserError. */
export function normalizeAddress(input: string): string {
  const raw = input.trim();
  if (!raw) return "";
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new UserError("That doesn't look like a web address. Write it like https://hire.yourcompany.com.");
  }
  if (!/^https?:$/.test(u.protocol) || !u.hostname || u.username || u.password)
    throw new UserError("The public address should start with https:// and name a host, like https://hire.yourcompany.com.");
  return u.origin;
}

/** Whether an address is one applicants elsewhere can't use: plain http, or this machine. */
export function addressWarning(origin: string | null): string | null {
  if (!origin) return null;
  const u = new URL(origin);
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(u.hostname)) return "This address only works on this computer. Applicants need one they can reach.";
  if (u.protocol !== "https:") return "This address isn't HTTPS. Browsers warn applicants on a form that isn't, and some won't record video.";
  return null;
}

/** Set or clear the public address. Owner only. Returns what's stored now. */
export async function setPublicAddress(userId: string, input: string) {
  await requireOwner(userId);
  const origin = normalizeAddress(input);
  if (!origin) {
    await db.setting.deleteMany({ where: { key: PUBLIC_URL } });
    return { publicAddress: null, warning: null };
  }
  await db.setting.upsert({ where: { key: PUBLIC_URL }, create: { key: PUBLIC_URL, value: origin }, update: { value: origin } });
  return { publicAddress: origin, warning: addressWarning(origin) };
}

// ---------------------------------------------------------------------------
// Sleep when idle: for a host that stops a quiet instance and starts it again
// on the next request, which only works if the background loop goes quiet
// too. Off by default, because on a host that never sleeps it changes nothing
// for the better, and on one that does, scheduled sends and reminders wait
// until something wakes the instance. See src/lib/idle.ts.
// ---------------------------------------------------------------------------

const SLEEP = "instance.sleepWhenIdle";

export async function sleepWhenIdle(): Promise<boolean> {
  return (await db.setting.findUnique({ where: { key: SLEEP } }))?.value === "on";
}

/** Turn it on or off. Owner only. Returns what's stored now. */
export async function setSleepWhenIdle(userId: string, on: boolean) {
  await requireOwner(userId);
  if (on) await db.setting.upsert({ where: { key: SLEEP }, create: { key: SLEEP, value: "on" }, update: { value: "on" } });
  else await db.setting.deleteMany({ where: { key: SLEEP } });
  rememberSleepWhenIdle(on);
  return { sleepWhenIdle: on };
}
