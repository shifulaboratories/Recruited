import { randomBytes, timingSafeEqual } from "node:crypto";
import type { User } from "@prisma/client";
import { db } from "@/lib/db";
import { hashToken } from "@/lib/ids";
import { UserError } from "@/lib/data/errors";
import { systemMail } from "@/lib/data/system-mail";

/**
 * Signing in without a password: a one-time link by email, or Google. Both are
 * for accounts that already exist. Nobody gets an account this way; accounts
 * still come only from /setup and team invites. Like users.ts this is about
 * accounts, not content, so nothing here takes a workspace's userId first:
 * the email (or Google's word for it) is the credential.
 *
 * The Google keys are instance settings. The client secret is written and
 * never read back to a person or a tool.
 */

const LINK_MINUTES = 20;

/**
 * Email a sign-in link to whoever owns this address. Says nothing about
 * whether there is an account: the caller answers the same either way.
 * `base` is the saved public address (mailLinkBase); with none, nothing is sent,
 * and the sign-in page doesn't offer emailed links.
 */
export async function sendSignInLink(email: string, base: string | null): Promise<void> {
  // No saved public address: the link would have to be built from the request's Host, which anyone can forge.
  if (!base) return;
  const user = await db.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user) return;
  const token = randomBytes(32).toString("base64url");
  await db.signInLink.create({ data: { tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + LINK_MINUTES * 60_000) } });
  await systemMail({
    to: user.email,
    subject: "Your Recruited sign-in link",
    text: [
      `Open this to sign in to Recruited. It works once, for ${LINK_MINUTES} minutes:`,
      "",
      `${base}${signInLinkPath(token)}`,
      "",
      "If you didn't ask for it, ignore this email; nobody can use it without opening it.",
    ].join("\n"),
  });
}

export function signInLinkPath(token: string) {
  return `/login/link/${token}`;
}

/** Whether a link can still be used, for the page that shows the button. Doesn't spend it. */
export async function signInLinkUsable(token: string) {
  const l = await db.signInLink.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: { select: { email: true } } } });
  return l && !l.usedAt && l.expiresAt > new Date() ? { email: l.user.email } : null;
}

/**
 * Spend a link and return its account. Spent in the same conditional write that
 * checks it, so two clicks can't both use it. Two-factor still applies: the
 * caller sends someone with it on to the code step.
 */
export async function redeemSignInLink(token: string) {
  const tokenHash = hashToken(token);
  const spent = await db.signInLink.updateMany({ where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
  if (spent.count !== 1) throw new UserError("This link has expired or was already used. Ask for a new one on the sign-in page.");
  const l = await db.signInLink.findUniqueOrThrow({ where: { tokenHash }, include: { user: true } });
  await db.signInLink.deleteMany({ where: { OR: [{ userId: l.userId, usedAt: { not: null } }, { expiresAt: { lt: new Date() } }] } });
  return l.user;
}

// ---------------------------------------------------------------------------
// Google. The authorization-code flow, by hand: the browser goes to Google
// with a random state also kept in a cookie, comes back with a code, and the
// server trades the code for an ID token over its own TLS connection with the
// client secret. A token got that way comes straight from Google, so its
// claims are read without checking a signature (OpenID Connect Core 3.1.3.7).
// ---------------------------------------------------------------------------

const GOOGLE_ID = "google.clientId";
const GOOGLE_SECRET = "google.clientSecret";

async function requireInstanceOwner(userId: string) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (u?.role !== "OWNER") throw new UserError("Only the instance's owner can change how people sign in.");
}

/** The keys, or null while Google sign-in is off. Server-side only: it holds the secret. */
export async function googleKeys(): Promise<{ clientId: string; clientSecret: string } | null> {
  const rows = await db.setting.findMany({ where: { key: { in: [GOOGLE_ID, GOOGLE_SECRET] } } });
  const clientId = rows.find((r) => r.key === GOOGLE_ID)?.value ?? "";
  const clientSecret = rows.find((r) => r.key === GOOGLE_SECRET)?.value ?? "";
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Whether Google sign-in is on, and the redirect address to register with Google. Never the secret. */
export async function googleStatus(base: string) {
  const keys = await googleKeys();
  return { on: !!keys, clientId: keys?.clientId ?? null, redirectUri: googleRedirectUri(base) };
}

export function googleRedirectUri(base: string) {
  return `${base}/api/auth/google/callback`;
}

/** Turn Google sign-in on with both keys, or off with two empty strings. Instance owner only. */
export async function setGoogleSignIn(userId: string, input: { clientId: string; clientSecret: string }, base: string) {
  await requireInstanceOwner(userId);
  const clientId = input.clientId.trim();
  const clientSecret = input.clientSecret.trim();
  if (!clientId && !clientSecret) {
    await db.setting.deleteMany({ where: { key: { in: [GOOGLE_ID, GOOGLE_SECRET] } } });
    return googleStatus(base);
  }
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId))
    throw new UserError("That isn't a Google client ID. It ends in .apps.googleusercontent.com; copy it from Google Cloud, APIs and Services, Credentials.");
  if (!/^[\w-]{10,100}$/.test(clientSecret)) throw new UserError("That doesn't look like a Google client secret. Copy it from the same OAuth client as the ID.");
  await db.$transaction([
    db.setting.upsert({ where: { key: GOOGLE_ID }, create: { key: GOOGLE_ID, value: clientId }, update: { value: clientId } }),
    db.setting.upsert({ where: { key: GOOGLE_SECRET }, create: { key: GOOGLE_SECRET, value: clientSecret }, update: { value: clientSecret } }),
  ]);
  return googleStatus(base);
}

/** Where to send the browser to start, given a fresh state. Null while it's off. */
export async function googleAuthUrl(base: string, state: string) {
  const keys = await googleKeys();
  if (!keys) return null;
  const q = new URLSearchParams({
    client_id: keys.clientId,
    redirect_uri: googleRedirectUri(base),
    response_type: "code",
    scope: "openid email",
    state,
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export function sameState(a: string, b: string) {
  return a.length === b.length && a.length > 0 && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/** Why a Google sign-in didn't finish, as /login?google=<reason> spells it. No address goes in the URL. */
export const GOOGLE_FAILURES = {
  off: "Google sign-in is off on this instance.",
  cancelled: "Google sign-in was cancelled.",
  state: "That Google sign-in took too long or started in another browser. Try again.",
  rejected: "Google didn't confirm that sign-in. Try again.",
  unverified: "Google hasn't verified that address, so it can't sign you in.",
  "no-account": "No account here uses that Google address. Sign in another way, or ask the workspace's owner to invite that address.",
} as const;
export type GoogleFailure = keyof typeof GOOGLE_FAILURES;

/**
 * Trade the code for the account it proves. Only a verified Google address that
 * matches an existing account signs in. `fetcher` is for the probe.
 */
export async function accountFromGoogle(code: string, base: string, fetcher: typeof fetch = fetch): Promise<{ user: User } | { failure: GoogleFailure }> {
  const keys = await googleKeys();
  if (!keys) return { failure: "off" };
  if (!code) return { failure: "rejected" };
  const r = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: keys.clientId, client_secret: keys.clientSecret, redirect_uri: googleRedirectUri(base), grant_type: "authorization_code" }),
  }).catch(() => null);
  if (!r?.ok) return { failure: "rejected" };
  const { id_token } = (await r.json().catch(() => ({}))) as { id_token?: string };
  const claims = decodeIdToken(id_token ?? "");
  if (!claims || claims.aud !== keys.clientId || !/^(https:\/\/)?accounts\.google\.com$/.test(String(claims.iss)) || Number(claims.exp) * 1000 < Date.now())
    return { failure: "rejected" };
  if (claims.email_verified !== true || typeof claims.email !== "string") return { failure: "unverified" };
  const user = await db.user.findUnique({ where: { email: claims.email.toLowerCase() } });
  return user ? { user } : { failure: "no-account" };
}

function decodeIdToken(token: string): Record<string, unknown> | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}
