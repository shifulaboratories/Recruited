import { createHash } from "node:crypto";
import { db } from "@/lib/db";

/**
 * Per-address limits on the public POST routes (apply, screening, reference,
 * booking) and on asking for a password reset. Instance-level, so no userId:
 * it holds no content and nothing in it is anyone's workspace. The address is
 * hashed with the route before it is stored, so the table can't be read back
 * into a list of who applied.
 *
 * Counted in Postgres, not memory, so the limit holds across restarts and
 * replicas, the same reason the MCP transport keeps no state.
 *
 * The limits are loose on purpose. Applicants on mobile networks in the
 * Philippines and elsewhere share one public address behind carrier NAT, so a
 * tight limit would turn real people away; this stops floods, not people.
 * The duplicate-email check in submitApplication does the fine-grained work.
 */

export type Route = "apply" | "screen" | "ref" | "book" | "reset" | "score" | "setup" | "withdraw" | "offer" | "survey" | "funnel" | "register";

/** Posts allowed per hashed address per hour: one limit per form, and one across all of them. */
export const LIMITS = { perTarget: 20, perAddress: 60 } as const;

const HOUR = 60 * 60 * 1000;

/**
 * The caller's address as the nearest proxy saw it, or "" when there's none.
 * X-Real-IP first (Railway's edge sets it and overwrites what the caller
 * sent), then the LAST X-Forwarded-For entry, which the nearest proxy appended.
 * The first entry is whatever the caller claimed, so a bot could rotate it to
 * walk past the limit.
 */
export function clientAddress(request: Request) {
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded ? forwarded.split(",").pop()!.trim() : "";
}

function hash(...parts: string[]) {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 40);
}

async function bump(key: string, window: Date) {
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateHit" ("key", "window", "count") VALUES (${key}, ${window}, 1)
    ON CONFLICT ("key", "window") DO UPDATE SET "count" = "RateHit"."count" + 1
    RETURNING "count"`;
  return Number(rows[0]?.count ?? 0);
}

/**
 * Count one post and say whether it's over the limit. `target` is the slug or
 * token the post names. Never throws: if the count can't be written, the post
 * goes through, because a hiccup here shouldn't lose an application.
 */
export async function overLimit(request: Request, route: Route, target: string): Promise<boolean> {
  const address = clientAddress(request);
  if (!address) return false;
  const now = Date.now();
  const window = new Date(now - (now % HOUR));
  try {
    const [one, all] = await Promise.all([bump(hash(address, route, target), window), bump(hash(address, "*"), window)]);
    return one > LIMITS.perTarget || all > LIMITS.perAddress;
  } catch (e) {
    console.error("[ratelimit] count failed", e);
    return false;
  }
}

/**
 * Sign-in. Counted on FAILED attempts only, so signing in never uses up a
 * try, and keyed by the address plus the email tried and by the address
 * alone. Not by the email alone: that would let anyone lock the owner out by
 * failing on their address from anywhere. Tighter than the public forms
 * because a password guess, unlike an application, has no good reason to
 * come ten times an hour.
 */
export const LOGIN_LIMITS = { perAccount: 10, perAddress: 30 } as const;

function loginKeys(request: Request, email: string) {
  const address = clientAddress(request);
  if (!address) return null;
  const now = Date.now();
  return {
    window: new Date(now - (now % HOUR)),
    account: hash(address, "login", email.trim().toLowerCase()),
    all: hash(address, "login*"),
  };
}

/** Whether sign-in from this address, for this email, is shut for the rest of the hour. Never throws. */
export async function loginLocked(request: Request, email: string): Promise<boolean> {
  const k = loginKeys(request, email);
  if (!k) return false;
  try {
    const rows = await db.rateHit.findMany({ where: { window: k.window, key: { in: [k.account, k.all] } } });
    const count = (key: string) => rows.find((r) => r.key === key)?.count ?? 0;
    return count(k.account) >= LOGIN_LIMITS.perAccount || count(k.all) >= LOGIN_LIMITS.perAddress;
  } catch (e) {
    console.error("[ratelimit] login check failed", e);
    return false;
  }
}

/** Count one failed sign-in. */
export async function loginFailed(request: Request, email: string) {
  const k = loginKeys(request, email);
  if (!k) return;
  try {
    await Promise.all([bump(k.account, k.window), bump(k.all, k.window)]);
  } catch (e) {
    console.error("[ratelimit] login count failed", e);
  }
}

export const TOO_MANY_LOGINS = "Too many wrong passwords from your network in the last hour. Try again in an hour, or reset your password.";

export const TOO_MANY = "Too many forms have been sent from your network in the last hour. Try again in an hour.";

/**
 * Codes typed at the two-factor step, per account per hour, right or wrong.
 * Each challenge already ends after five wrong codes, but a challenge only
 * costs a correct password (or an emailed link), so without this someone
 * holding the password could start challenge after challenge and walk the
 * million codes. Keyed by the account alone on purpose: getting here takes
 * the password, so only its owner, or someone who already has it, can use
 * the hour up. Counted before the code is checked, so requests sent at once
 * can't all slip under the limit.
 */
export const CODE_LIMIT = 15;

export async function codeAttempt(personId: string): Promise<{ over: boolean }> {
  const now = Date.now();
  const window = new Date(now - (now % HOUR));
  try {
    return { over: (await bump(hash(personId, "2fa"), window)) > CODE_LIMIT };
  } catch (e) {
    console.error("[ratelimit] code count failed", e);
    return { over: false };
  }
}

export const TOO_MANY_CODES = "Too many codes have been tried for this account in the last hour. Wait an hour and sign in again.";
