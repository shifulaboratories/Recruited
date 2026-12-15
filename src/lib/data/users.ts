import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { UserError } from "@/lib/data/errors";

/**
 * Accounts. Instance-level, not content: nothing here reads a job, a candidate
 * or an answer, which is why these functions do not take a userId first.
 */

export function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string) {
  const [kind, saltHex, hashHex] = stored.split("$");
  if (kind !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const got = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(expected, got);
}

/** Checked against when there's no such account, so a wrong email takes as long as a wrong password and the time doesn't say which addresses have one. */
let decoy: string | null = null;

export async function userByLogin(email: string, password: string) {
  const user = await db.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user) {
    decoy ??= hashPassword(randomBytes(16).toString("hex"));
    verifyPassword(password, decoy);
    return null;
  }
  return verifyPassword(password, user.passwordHash) ? user : null;
}

// ---------------------------------------------------------------------------
// First run. An instance with nobody on it opens /setup, where the first
// person names themselves, their company and the public address, and becomes
// the owner. So that a stranger can't claim a fresh public instance first, the
// page asks for a one-time code the server prints when it starts with nobody
// on it; only its SHA-256 is kept. `npm run dev` skips the code.
// ---------------------------------------------------------------------------

const SETUP_CODE = "setup.codeHash";
const SETUP_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** True while the instance has no accounts: every page sends you to /setup. */
export async function needsSetup() {
  return (await db.user.count()) === 0;
}

/** A setup code like "k7mp-q2xa", printed once at boot on an empty instance. Replaces any earlier one. */
export async function issueSetupCode(): Promise<string | null> {
  if (!(await needsSetup())) {
    await db.setting.deleteMany({ where: { key: SETUP_CODE } });
    return null;
  }
  const bytes = randomBytes(8);
  let code = "";
  for (let i = 0; i < 8; i++) code += SETUP_ALPHABET[bytes[i] % SETUP_ALPHABET.length];
  code = `${code.slice(0, 4)}-${code.slice(4)}`;
  const value = hashToken(normalizeCode(code));
  await db.setting.upsert({ where: { key: SETUP_CODE }, create: { key: SETUP_CODE, value }, update: { value } });
  return code;
}

function normalizeCode(code: string) {
  return code.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export type SetupInput = { name: string; email: string; password: string; companyName: string; code?: string; skipCode?: boolean };

/**
 * Make the owner account on an empty instance. Checks the code (unless
 * skipCode, for development), then makes the account in one transaction that
 * fails if anyone got there first. Returns the new owner.
 */
export async function completeSetup(input: SetupInput) {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const companyName = input.companyName.trim();
  if (!name) throw new UserError("Add your name. Applicants see it on messages you send.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError("That email address doesn't look right.");
  if (input.password.length < 10) throw new UserError("Use at least 10 characters for the password.");
  if (!companyName) throw new UserError("Add your company's name. Every apply page shows it.");
  return db.$transaction(async (tx) => {
    if ((await tx.user.count()) > 0) throw new UserError("This instance is already set up. Sign in instead.");
    if (!input.skipCode) {
      const stored = (await tx.setting.findUnique({ where: { key: SETUP_CODE } }))?.value;
      const given = hashToken(normalizeCode(input.code ?? ""));
      if (!stored || stored.length !== given.length || !timingSafeEqual(Buffer.from(stored), Buffer.from(given)))
        throw new UserError("That setup code doesn't match. Use the one in the server's log from its most recent start.");
    }
    await tx.setting.deleteMany({ where: { key: SETUP_CODE } });
    return tx.user.create({ data: { email, name, companyName, passwordHash: hashPassword(input.password), role: "OWNER" } });
  }, { isolationLevel: "Serializable" });
}

/** How applicants' pages look: the brand's dark, light, or whatever the applicant's device prefers. */
export const PUBLIC_THEMES = ["dark", "light", "system"] as const;

export async function updateAccount(
  userId: string,
  input: { name?: string; email?: string; companyName?: string; companyAbout?: string; companyWebsite?: string; careersSlug?: string; password?: string; publicTheme?: string; currentPassword?: string },
) {
  const data: Record<string, string | null> = {};
  // The email and the password are how this account signs in, so changing either asks for the
  // password it has now: a browser left signed in isn't enough to take the account over.
  const proveIt = async () => {
    const me = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
    if (!me || !verifyPassword(input.currentPassword ?? "", me.passwordHash))
      throw new UserError("To change your email or password, type your current password too. Forgot it? Sign out and use Forgot your password.");
  };
  if (input.careersSlug !== undefined) {
    const c = input.careersSlug.trim().toLowerCase();
    if (c && !/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(c))
      throw new UserError("The careers address takes lowercase letters, numbers and dashes, up to 40, like acme or acme-labs.");
    if (c && (await db.user.findFirst({ where: { careersSlug: c, NOT: { id: userId } } }))) throw new UserError("Another workspace on this instance uses that careers address.");
    data.careersSlug = c || null;
  }
  if (input.name !== undefined) {
    if (!input.name.trim()) throw new UserError("Your name can't be blank; teammates and applicants see it.");
    data.name = input.name.trim();
  }
  if (input.companyName !== undefined) {
    // Every apply page, careers page and email leads with it, so it can change but not go blank.
    if (!input.companyName.trim()) throw new UserError("The company name can't be blank; every apply page leads with it.");
    data.companyName = input.companyName.trim();
  }
  if (input.companyAbout !== undefined) {
    if (input.companyAbout.length > 2000) throw new UserError("Keep the company description under 2000 characters.");
    data.companyAbout = input.companyAbout.trim();
  }
  if (input.companyWebsite !== undefined) {
    const w = input.companyWebsite.trim();
    if (w && !/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(w)) throw new UserError("The website should be a full address, starting with https://.");
    data.companyWebsite = w;
  }
  if (input.publicTheme !== undefined) {
    if (!(PUBLIC_THEMES as readonly string[]).includes(input.publicTheme)) throw new UserError(`The look of applicants' pages is one of ${PUBLIC_THEMES.join(", ")}.`);
    data.publicTheme = input.publicTheme;
  }
  if (input.email !== undefined) {
    const email = input.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError("That email address doesn't look right.");
    const was = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (email !== was?.email) {
      const taken = await db.user.findFirst({ where: { email, NOT: { id: userId } } });
      if (taken) throw new UserError("Another account uses that email.");
      await proveIt();
      data.email = email;
    }
  }
  if (input.password) {
    if (input.password.length < 10) throw new UserError("Use at least 10 characters for the password.");
    await proveIt();
    data.passwordHash = hashPassword(input.password);
  }
  return db.user.update({ where: { id: userId }, data });
}

// ---------------------------------------------------------------------------
// Password reset. A link carries a random token; only its SHA-256 is stored.
// It works once, for an hour, and using it signs the account out everywhere.
// This server sends no mail, so a link reaches its owner one of two ways: the
// connected assistant asks for one (resetLinkFor, behind the MCP token), or
// the sign-in page's "Forgot your password?" prints it to the server log,
// where whoever runs the instance can read it.
// ---------------------------------------------------------------------------

const RESET_MINUTES = 60;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function resetPath(token: string) {
  return `/reset/${token}`;
}

async function mintReset(userId: string) {
  const token = randomBytes(32).toString("base64url");
  await db.passwordReset.create({ data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_MINUTES * 60_000) } });
  return { token, minutes: RESET_MINUTES };
}

/** A reset link for the signed-in or connected person's own account. */
export async function resetLinkFor(userId: string) {
  return mintReset(userId);
}

/** A reset link for whoever owns this email, or null. The caller must not say which. */
export async function resetLinkForEmail(email: string) {
  const user = await db.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user) return null;
  return { ...(await mintReset(user.id)), email: user.email };
}

/** Whether a reset link can still be used, for the page that shows the form. */
export async function resetIsUsable(token: string) {
  const r = await db.passwordReset.findUnique({ where: { tokenHash: hashToken(token) } });
  return !!r && !r.usedAt && r.expiresAt > new Date();
}

/**
 * Set a new password from a reset link. The link is spent in the same
 * conditional write that checks it, so two submits can't both use it, and
 * every session the account had is ended.
 */
export async function resetPassword(token: string, password: string) {
  if (password.length < 10) throw new UserError("Use at least 10 characters for the password.");
  const tokenHash = hashToken(token);
  return db.$transaction(async (tx) => {
    const spent = await tx.passwordReset.updateMany({ where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
    if (spent.count !== 1) throw new UserError("This link has expired or was already used. Ask for a new one.");
    const r = await tx.passwordReset.findUniqueOrThrow({ where: { tokenHash } });
    await tx.user.update({ where: { id: r.userId }, data: { passwordHash: hashPassword(password) } });
    await tx.session.deleteMany({ where: { userId: r.userId } });
    await tx.passwordReset.deleteMany({ where: { userId: r.userId, usedAt: null } });
    return { userId: r.userId };
  });
}

// ---------------------------------------------------------------------------
// Sessions: the browsers one person is signed in on. Their own, so these take
// the person's id, like the password reset above.
// ---------------------------------------------------------------------------

/** The person's live sessions, most recently used first, with this browser's marked. */
export async function listSessions(personId: string, currentHash: string | null) {
  const rows = await db.session.findMany({ where: { userId: personId, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" } });
  return rows.map((s) => ({ id: s.tokenHash.slice(0, 12), current: s.tokenHash === currentHash, userAgent: s.userAgent, signedInAt: s.createdAt, lastSeenAt: s.lastSeenAt }));
}

/** End every session but this browser's. Returns how many ended. */
export async function signOutOthers(personId: string, keepHash: string | null) {
  const r = await db.session.deleteMany({ where: { userId: personId, ...(keepHash ? { tokenHash: { not: keepHash } } : {}) } });
  return { ended: r.count };
}

// ---------------------------------------------------------------------------
// Deleting a workspace: its owner's account, every teammate's account and
// everything the workspace holds, in one transaction. Takes the workspace's
// userId first like any content function. It asks for the company name (or,
// with none set, the owner's email) typed back, so a slip can't do it, and a
// dry run says what would go. On an instance left with nobody on it, /setup
// opens again with a fresh code in the server log.
// ---------------------------------------------------------------------------

export async function deleteWorkspace(userId: string, input: { confirm?: string; dryRun?: boolean }) {
  const owner = await db.user.findUnique({ where: { id: userId }, select: { companyName: true, email: true } });
  if (!owner) throw new UserError("No such workspace.");
  const [jobs, applications, teammates] = await Promise.all([
    db.job.count({ where: { userId } }),
    db.application.count({ where: { userId } }),
    db.membership.count({ where: { workspaceId: userId } }),
  ]);
  const confirmWith = owner.companyName.trim() || owner.email;
  const counts = { jobs, applications, teammates };
  if (input.dryRun) return { deleted: false, wouldDelete: counts, confirmWith };
  if ((input.confirm ?? "").trim().toLowerCase() !== confirmWith.toLowerCase())
    throw new UserError(`To delete the workspace, type its name exactly: ${confirmWith}. Nothing was deleted.`);
  await db.$transaction([db.user.deleteMany({ where: { membership: { workspaceId: userId } } }), db.user.delete({ where: { id: userId } })]);
  const instanceEmpty = await needsSetup();
  if (instanceEmpty) {
    const { provisionOwner } = await import("@/lib/provision");
    await provisionOwner();
  }
  return { deleted: true, counts, instanceEmpty };
}
