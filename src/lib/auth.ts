import { randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import type { User } from "@prisma/client";
import { db } from "@/lib/db";
import { hashToken } from "@/lib/ids";
import { publicAddress } from "@/lib/data/settings";
import { seatFor, type Seat } from "@/lib/data/team";
import { mustSetUp, startChallenge } from "@/lib/data/two-factor";

export const SESSION_COOKIE = "recruited_session";
/**
 * A session renews each time it's used and lapses after IDLE_DAYS without use,
 * but never outlives MAX_DAYS from sign-in. The cookie is set once, to the
 * cap, because a page can't set cookies; the server enforces the idle rule.
 * Renewal writes at most once an hour per session.
 */
const IDLE_DAYS = 14;
const MAX_DAYS = 90;
const DAY = 86400_000;

export async function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const userAgent = ((await headers()).get("user-agent") ?? "").slice(0, 300);
  await db.session.create({ data: { tokenHash: hashToken(token), userId, expiresAt: new Date(now + IDLE_DAYS * DAY), userAgent } });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: new Date(now + MAX_DAYS * DAY),
  });
}

/**
 * Where to go once signed in. A page that needs someone signed in first, such
 * as Claude's Allow screen (/oauth/authorize), leaves its own path in a
 * short-lived cookie; every way of signing in ends with
 * redirect(await afterSignInPath()), which takes it back there once.
 */
export const NEXT_COOKIE = "recruited_next";

export async function afterSignInPath() {
  const jar = await cookies();
  const next = jar.get(NEXT_COOKIE)?.value;
  if (next) jar.delete(NEXT_COOKIE);
  // Only a path on this site, never //elsewhere or an absolute URL.
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/jobs";
}

/**
 * The end of every sign-in that proved who someone is without the code step:
 * an emailed link, Google. Someone with two-factor sign-in on still gives a
 * code, so this starts the challenge instead of a session for them.
 */
export async function completeSignIn(user: Pick<User, "id" | "totpEnabledAt">): Promise<never> {
  if (user.totpEnabledAt) {
    const c = await startChallenge(user.id);
    await setChallengeCookie(c.token, c.minutes);
    redirect("/login/code");
  }
  await createSession(user.id);
  redirect(await afterSignInPath());
}

/** The second half of a two-factor sign-in, held between the password and the code. */
export const CHALLENGE_COOKIE = "recruited_2fa";

export async function setChallengeCookie(token: string, minutes: number) {
  (await cookies()).set(CHALLENGE_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/login",
    maxAge: minutes * 60,
  });
}

export async function challengeToken() {
  return (await cookies()).get(CHALLENGE_COOKIE)?.value ?? null;
}

export async function clearChallengeCookie() {
  (await cookies()).delete({ name: CHALLENGE_COOKIE, path: "/login" });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  jar.delete(SESSION_COOKIE);
}

/** The hash of this browser's session, so Settings can mark it and keep it when signing out the rest. */
export async function currentSessionHash() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? hashToken(token) : null;
}

export async function currentUser() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const s = await db.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  const now = Date.now();
  if (!s || s.expiresAt.getTime() < now || s.createdAt.getTime() + MAX_DAYS * DAY < now) return null;
  if (now - s.lastSeenAt.getTime() > 3600_000) {
    const expiresAt = new Date(Math.min(now + IDLE_DAYS * DAY, s.createdAt.getTime() + MAX_DAYS * DAY));
    await db.session.updateMany({ where: { tokenHash: s.tokenHash }, data: { lastSeenAt: new Date(now), expiresAt } });
  }
  return s.user;
}

/**
 * The signed-in user for a route that answers with a file rather than a page:
 * null when nobody is signed in, and also when their workspace requires
 * two-factor sign-in and they haven't set it up, the same line requireSeat draws.
 */
export async function currentFileUser() {
  const user = await currentUser();
  if (!user || (await mustSetUp(user))) return null;
  return user;
}

/** The signed-in user, or a redirect to sign in. Pages and server actions resolve the caller only here. */
export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * The signed-in person, the workspace they work in, and their seat in it. Pages
 * and actions pass seat.userId (the workspace) to every data call, and the
 * person's own id only to what is theirs: their account and their connection.
 */
export async function requireSeat(): Promise<{ person: User; workspace: User; seat: Seat; userId: string }> {
  const person = await requireUser();
  // A workspace that requires two-factor sign-in lets nobody in without it; /two-factor sets it up.
  if (await mustSetUp(person)) redirect("/two-factor");
  const seat = await seatFor(person);
  const workspace = seat.userId === person.id ? person : await db.user.findUnique({ where: { id: seat.userId } });
  if (!workspace) redirect("/login");
  return { person, workspace, seat, userId: seat.userId };
}

/**
 * Where this instance is reachable: the public address set in Settings, or,
 * until one is, the request's own headers. Every link that leaves the app goes
 * through here or baseUrlFromRequest, so a set address also closes off links
 * built from a forged Host header.
 */
export async function baseUrl() {
  const set = await publicAddress();
  if (set) return set;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (/^(localhost|127\.)/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

export async function baseUrlFromRequest(request: Request) {
  const set = await publicAddress();
  if (set) return set;
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}
