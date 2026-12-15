import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { hashToken } from "@/lib/ids";
import { UserError } from "@/lib/data/errors";
import { verifyPassword } from "@/lib/data/users";
import { codeAttempt, TOO_MANY_CODES } from "@/lib/data/ratelimit";
import { newRecoveryCodes, newSecret, normalizeRecoveryCode, otpauthUri, verifyCode } from "@/lib/totp";

/**
 * Two-factor sign-in with an authenticator app. Optional for each person; the
 * owner can require it for the whole workspace. Like users.ts this is about
 * accounts, not content, so most functions take the person's own id. The two
 * that act on a workspace (requiring it, clearing a teammate's) take the
 * workspace's id first and only touch its own members.
 *
 * None of this is reachable over MCP on purpose: the connection an assistant
 * holds shouldn't be able to weaken how people sign in (see DECISIONS).
 */

const CHALLENGE_MINUTES = 10;
const CHALLENGE_TRIES = 5;
const ISSUER = "Recruited";

export async function twoFactorStatus(personId: string) {
  const u = await db.user.findUnique({ where: { id: personId }, select: { totpEnabledAt: true, recoveryCodes: true } });
  return { on: !!u?.totpEnabledAt, since: u?.totpEnabledAt ?? null, recoveryCodesLeft: u?.recoveryCodes.length ?? 0 };
}

/** Start setting up: a new secret, not yet in force, and the address an app scans or takes typed in. */
export async function beginTwoFactor(personId: string) {
  const u = await db.user.findUnique({ where: { id: personId }, select: { email: true, totpEnabledAt: true } });
  if (!u) throw new UserError("No such account.");
  if (u.totpEnabledAt) throw new UserError("Two-factor sign-in is already on. Turn it off first to move it to a new app.");
  const secret = newSecret();
  await db.user.update({ where: { id: personId }, data: { totpSecret: secret } });
  return { secret, uri: otpauthUri(ISSUER, u.email, secret) };
}

/** The secret being set up, if there is one, so the page can show it again after a wrong code. */
export async function pendingTwoFactor(personId: string) {
  const u = await db.user.findUnique({ where: { id: personId }, select: { email: true, totpSecret: true, totpEnabledAt: true } });
  if (!u?.totpSecret || u.totpEnabledAt) return null;
  return { secret: u.totpSecret, uri: otpauthUri(ISSUER, u.email, u.totpSecret) };
}

/** Finish setting up with a code from the app. Returns the recovery codes, shown once. */
export async function confirmTwoFactor(personId: string, code: string, now = Date.now()) {
  const u = await db.user.findUnique({ where: { id: personId } });
  if (!u?.totpSecret || u.totpEnabledAt) throw new UserError("Start setting up two-factor sign-in first.");
  const step = verifyCode(u.totpSecret, code, now);
  if (step === null) throw new UserError("That code doesn't match. Check the app shows Recruited, and type the six digits it shows now.");
  const codes = newRecoveryCodes();
  await db.user.update({
    where: { id: personId },
    data: { totpEnabledAt: new Date(now), totpLastStep: step, recoveryCodes: codes.map((c) => hashToken(normalizeRecoveryCode(c))) },
  });
  return { recoveryCodes: codes };
}

/** Turn it off. Asks for the password, so a session left open isn't enough. */
export async function disableTwoFactor(personId: string, password: string) {
  const u = await db.user.findUnique({ where: { id: personId } });
  if (!u) throw new UserError("No such account.");
  if (!verifyPassword(password, u.passwordHash)) throw new UserError("That isn't your password.");
  if (u.totpEnabledAt && (await requiredFor(personId))) throw new UserError("Your workspace requires two-factor sign-in, so it stays on. The owner can change that under Settings, Team.");
  await db.user.update({ where: { id: personId }, data: { totpSecret: null, totpEnabledAt: null, totpLastStep: 0, recoveryCodes: [] } });
  return { on: false };
}

/** Fresh recovery codes, replacing the old ones. */
export async function renewRecoveryCodes(personId: string) {
  const u = await db.user.findUnique({ where: { id: personId }, select: { totpEnabledAt: true } });
  if (!u?.totpEnabledAt) throw new UserError("Two-factor sign-in is off.");
  const codes = newRecoveryCodes();
  await db.user.update({ where: { id: personId }, data: { recoveryCodes: codes.map((c) => hashToken(normalizeRecoveryCode(c))) } });
  return { recoveryCodes: codes };
}

/** Whether this person's workspace requires two-factor sign-in. */
export async function requiredFor(personId: string) {
  const m = await db.membership.findUnique({ where: { userId: personId }, select: { workspace: { select: { requireTwoFactor: true } } } });
  if (m) return m.workspace.requireTwoFactor;
  const u = await db.user.findUnique({ where: { id: personId }, select: { requireTwoFactor: true } });
  return !!u?.requireTwoFactor;
}

/** Whether this person must set it up before they can do anything else. */
export async function mustSetUp(person: { id: string; totpEnabledAt: Date | null }) {
  return !person.totpEnabledAt && (await requiredFor(person.id));
}

// ---------------------------------------------------------------------------
// The workspace's rule. userId is the workspace (the owner's account).
// ---------------------------------------------------------------------------

/** Require it for everyone, or stop requiring it. The owner has to have it on first, so they aren't locked out by their own rule. */
export async function setRequireTwoFactor(userId: string, on: boolean) {
  const owner = await db.user.findUnique({ where: { id: userId }, select: { totpEnabledAt: true } });
  if (on && !owner?.totpEnabledAt) throw new UserError("Turn on two-factor sign-in for your own account first, under Settings, Account.");
  await db.user.update({ where: { id: userId }, data: { requireTwoFactor: on } });
  return { required: on };
}

/** Clear a teammate's two-factor sign-in when they've lost their phone and their codes. They set it up again at their next sign-in if it's required. */
export async function resetTeammateTwoFactor(userId: string, memberId: string) {
  if (memberId === userId) throw new UserError("That's the owner. The owner uses a recovery code, or turns it off under Settings, Account.");
  const m = await db.membership.findFirst({ where: { workspaceId: userId, userId: memberId } });
  if (!m) throw new UserError("No teammate with that id in this workspace.");
  await db.$transaction([
    db.user.update({ where: { id: memberId }, data: { totpSecret: null, totpEnabledAt: null, totpLastStep: 0, recoveryCodes: [] } }),
    db.session.deleteMany({ where: { userId: memberId } }),
    db.loginChallenge.deleteMany({ where: { userId: memberId } }),
  ]);
  return { reset: true };
}

// ---------------------------------------------------------------------------
// Signing in: the password made a challenge; a code spends it.
// ---------------------------------------------------------------------------

/** After the password matched, for someone with it on. The token goes in a short cookie. */
export async function startChallenge(personId: string) {
  const token = randomBytes(32).toString("base64url");
  await db.loginChallenge.deleteMany({ where: { OR: [{ userId: personId }, { expiresAt: { lt: new Date() } }] } });
  await db.loginChallenge.create({ data: { tokenHash: hashToken(token), userId: personId, expiresAt: new Date(Date.now() + CHALLENGE_MINUTES * 60_000) } });
  return { token, minutes: CHALLENGE_MINUTES };
}

/** Whether a challenge token is still good, so the code page can send someone back to the password. */
export async function challengeOpen(token: string) {
  const c = await db.loginChallenge.findUnique({ where: { tokenHash: hashToken(token) } });
  return !!c && c.expiresAt > new Date() && c.tries < CHALLENGE_TRIES;
}

/**
 * Spend a challenge on a code from the app or a recovery code. Returns the
 * person's id to sign in, and whether a recovery code was used and how many are
 * left. A wrong code counts against the challenge; five end it.
 */
export async function finishChallenge(token: string, code: string, now = Date.now()) {
  const tokenHash = hashToken(token);
  const c = await db.loginChallenge.findUnique({ where: { tokenHash }, include: { user: true } });
  if (!c || c.expiresAt.getTime() < now || c.tries >= CHALLENGE_TRIES) throw new UserError("That sign-in has expired. Start again with your password.");
  const u = c.user;
  if ((await codeAttempt(u.id)).over) {
    await db.loginChallenge.deleteMany({ where: { tokenHash } });
    throw new UserError(TOO_MANY_CODES);
  }
  const wrong = async () => {
    await db.loginChallenge.update({ where: { tokenHash }, data: { tries: { increment: 1 } } });
    const left = CHALLENGE_TRIES - c.tries - 1;
    throw new UserError(left > 0 ? `That code doesn't match. ${left} more ${left === 1 ? "try" : "tries"}.` : "That code doesn't match either. Start again with your password.");
  };
  if (!u.totpSecret || !u.totpEnabledAt) {
    await db.loginChallenge.delete({ where: { tokenHash } });
    return { personId: u.id, usedRecoveryCode: false, recoveryCodesLeft: 0 };
  }
  const typed = code.trim();
  if (/^\d[\d\s]*$/.test(typed)) {
    const step = verifyCode(u.totpSecret, typed, now, u.totpLastStep);
    if (step === null) return wrong();
    // Only the first request with this step wins, so a code works once even when sent twice at the same moment.
    const won = await db.user.updateMany({ where: { id: u.id, totpLastStep: { lt: step } }, data: { totpLastStep: step } });
    if (!won.count) return wrong();
    await db.loginChallenge.delete({ where: { tokenHash } });
    return { personId: u.id, usedRecoveryCode: false, recoveryCodesLeft: u.recoveryCodes.length };
  }
  const hash = hashToken(normalizeRecoveryCode(typed));
  if (!u.recoveryCodes.includes(hash)) return wrong();
  const left = u.recoveryCodes.filter((h) => h !== hash);
  const won = await db.user.updateMany({ where: { id: u.id, recoveryCodes: { has: hash } }, data: { recoveryCodes: left } });
  if (!won.count) return wrong();
  await db.loginChallenge.delete({ where: { tokenHash } });
  return { personId: u.id, usedRecoveryCode: true, recoveryCodesLeft: left.length };
}
