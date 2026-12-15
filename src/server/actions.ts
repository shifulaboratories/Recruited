"use server";

import type { JobStatus, ListingStatus, Stage, Tier } from "@prisma/client";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { afterSignInPath, baseUrl, challengeToken, clearChallengeCookie, completeSignIn, createSession, currentSessionHash, destroySession, requireSeat, requireUser, setChallengeCookie } from "@/lib/auth";
import * as twoFactor from "@/lib/data/two-factor";
import { cookies, headers } from "next/headers";
import { BLIND_COOKIE } from "@/lib/blind";
import * as jobs from "@/lib/data/jobs";
import * as listings from "@/lib/data/listings";
import * as applications from "@/lib/data/applications";
import * as connections from "@/lib/data/connections";
import * as oauth from "@/lib/data/oauth";
import * as messages from "@/lib/data/messages";
import * as mailbox from "@/lib/data/mailbox";
import * as offsite from "@/lib/data/offsite";
import * as privacy from "@/lib/data/privacy";
import * as imports from "@/lib/data/imports";
import * as interviews from "@/lib/data/interviews";
import * as probes from "@/lib/data/probes";
import * as references from "@/lib/data/references";
import * as share from "@/lib/data/share";
import * as closeout from "@/lib/data/closeout";
import * as sample from "@/lib/data/sample";
import * as users from "@/lib/data/users";
import * as settings from "@/lib/data/settings";
import * as team from "@/lib/data/team";
import * as onboarding from "@/lib/data/onboarding";
import * as forms from "@/lib/data/forms";
import * as starters from "@/lib/data/starters";
import * as push from "@/lib/data/push";
import * as templates from "@/lib/data/templates";
import * as find from "@/lib/data/find";
import * as views from "@/lib/data/views";
import * as briefMail from "@/lib/data/brief-mail";
import * as notifyData from "@/lib/data/notify";
import * as replies from "@/lib/data/replies";
import * as signIn from "@/lib/data/sign-in";
import { mailLinkBase, NO_ADDRESS, systemMail } from "@/lib/data/system-mail";
import * as approvals from "@/lib/data/approvals";
import * as checkins from "@/lib/data/checkins";
import * as plan from "@/lib/data/plan";
import * as texting from "@/lib/data/texting";
import { parseKitText } from "@/lib/kits";
import { updateAccount, userByLogin } from "@/lib/data/users";
import { loginFailed, loginLocked, overLimit, TOO_MANY_LOGINS } from "@/lib/data/ratelimit";
import { UserError } from "@/lib/data/errors";
import { boardByKey } from "@/lib/boards";
import { toolAllowed } from "@/lib/team";

/**
 * Server actions for the UI. None takes a userId: the caller is resolved from
 * the session cookie, and every rule lives in src/lib/data, shared with the
 * MCP tools.
 */

export type ActionState = { error?: string; ok?: string } | undefined;

/**
 * The signed-in person's seat, after checking it may do this: owner-only,
 * owners and recruiters only, or reaching the given application, interview or
 * job. A refusal is a UserError; the screens hide what a role can't do, so one
 * only reaches someone who went around them.
 */
async function seated(check: { owner?: true; full?: true; tool?: string; applicationId?: string; interviewId?: string; jobId?: string } = {}) {
  const s = await requireSeat();
  if (check.owner) team.requireOwner(s.seat);
  if (check.full) team.requireFull(s.seat);
  // The same line the role's tools draw: what an assistant can't do for them, the screen can't either.
  if (check.tool && !toolAllowed(s.seat.role, check.tool)) throw new UserError("You don't have access to that in this workspace.");
  await team.reach(s.seat, { applicationId: check.applicationId, interviewId: check.interviewId, jobId: check.jobId });
  return s;
}

/** Who is asking, for the owner's sign-off. From the session, never the form. */
function actorFor(s: { person: { id: string; name: string; email: string }; seat: { role: string } }): approvals.Actor {
  return { personId: s.person.id, owner: s.seat.role === "OWNER", name: s.person.name || s.person.email };
}

async function attempt(fn: () => Promise<void>, okMessage?: string): Promise<ActionState> {
  try {
    await fn();
    return okMessage ? { ok: okMessage } : undefined;
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

export async function login(_: ActionState, form: FormData): Promise<ActionState> {
  const request = new Request("http://local/login", { headers: await headers() });
  const email = String(form.get("email") ?? "").slice(0, 320);
  if (await loginLocked(request, email)) return { error: TOO_MANY_LOGINS };
  const user = await userByLogin(email, String(form.get("password") ?? ""));
  if (!user) {
    await loginFailed(request, email);
    return { error: "That email and password don't match an account." };
  }
  if (user.totpEnabledAt) {
    const c = await twoFactor.startChallenge(user.id);
    await setChallengeCookie(c.token, c.minutes);
    redirect("/login/code");
  }
  await createSession(user.id);
  redirect(await afterSignInPath());
}

/** The second step of signing in: a code from the authenticator app, or a recovery code. */
export async function loginCodeAction(_: ActionState, form: FormData): Promise<ActionState> {
  const token = await challengeToken();
  if (!token) return { error: "That sign-in has expired. Start again with your password." };
  let done: Awaited<ReturnType<typeof twoFactor.finishChallenge>> | null = null;
  const r = await attempt(async () => {
    done = await twoFactor.finishChallenge(token, String(form.get("code") ?? "").slice(0, 40));
  });
  if (r?.error || !done) return r;
  const signedIn: Awaited<ReturnType<typeof twoFactor.finishChallenge>> = done;
  await clearChallengeCookie();
  await createSession(signedIn.personId);
  // After a recovery code, Account says how many are left.
  redirect(signedIn.usedRecoveryCode ? "/settings?tab=account&recovered=1" : await afterSignInPath());
}

export type TwoFactorState = { error?: string; codes?: string[] } | undefined;

export async function beginTwoFactorAction() {
  const person = await requireUser();
  await twoFactor.beginTwoFactor(person.id);
  revalidatePath("/settings");
  revalidatePath("/two-factor");
}

export async function confirmTwoFactorAction(_: TwoFactorState, form: FormData): Promise<TwoFactorState> {
  const person = await requireUser();
  try {
    const { recoveryCodes } = await twoFactor.confirmTwoFactor(person.id, String(form.get("code") ?? ""));
    return { codes: recoveryCodes };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

export async function renewRecoveryCodesAction(_: TwoFactorState): Promise<TwoFactorState> {
  const person = await requireUser();
  try {
    return { codes: (await twoFactor.renewRecoveryCodes(person.id)).recoveryCodes };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

export async function disableTwoFactorAction(_: ActionState, form: FormData): Promise<ActionState> {
  const person = await requireUser();
  const r = await attempt(() => twoFactor.disableTwoFactor(person.id, String(form.get("password") ?? "")).then(() => undefined), "Two-factor sign-in is off.");
  revalidatePath("/settings");
  return r;
}

/** Owner: require two-factor sign-in for everyone in the workspace, or stop. */
export async function requireTwoFactorAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ owner: true });
  const on = form.get("on") === "1";
  const r = await attempt(() => twoFactor.setRequireTwoFactor(userId, on).then(() => undefined), on ? "Required. Anyone without it sets it up at their next page." : "No longer required.");
  revalidatePath("/settings");
  return r;
}

/** Owner: clear a teammate's two-factor sign-in after they lost their phone and their codes. */
export async function resetTeammateTwoFactorAction(memberId: string) {
  const { userId } = await seated({ owner: true });
  await twoFactor.resetTeammateTwoFactor(userId, memberId);
  revalidatePath("/settings");
}

/**
 * First run: make the owner account from /setup, with the company, the public
 * address, how long to keep applicants and, if asked, the sample role. Every
 * rule lives in completeSetup and the settings functions; this only reads the
 * form and signs the new owner in.
 */
export async function setupAction(_: ActionState, form: FormData): Promise<ActionState> {
  const request = new Request("http://local/setup", { headers: await headers() });
  if (await overLimit(request, "setup", "setup")) return { error: "Too many tries from your network in the last hour. Try again in an hour." };
  const get = (k: string) => String(form.get(k) ?? "");
  let ownerId = "";
  const r = await attempt(async () => {
    const address = settings.normalizeAddress(get("publicAddress"));
    const months = Number(get("retentionMonths") || 12);
    const owner = await users.completeSetup({
      name: get("name"),
      email: get("email"),
      password: get("password"),
      companyName: get("companyName"),
      code: get("code"),
      skipCode: process.env.NODE_ENV === "development",
    });
    ownerId = owner.id;
    if (address) await settings.setPublicAddress(owner.id, address);
    await privacy.setRetention(owner.id, { months: Number.isFinite(months) ? months : 12 });
    if (form.get("sample") === "1") await sample.loadSampleWorkspace(owner.id);
  });
  if (r?.error && !ownerId) return r;
  await createSession(ownerId);
  redirect("/start");
}

/**
 * "Forgot your password?" The link goes by email from the instance's mailbox
 * when the owner connected one, and to the server log when not, where whoever
 * runs the instance reads it. The answer is the same whether or not the
 * address has an account.
 */
export async function forgotPassword(_: ActionState, form: FormData): Promise<ActionState> {
  const h = await headers();
  const request = new Request("http://local/reset", { headers: h });
  const email = String(form.get("email") ?? "").slice(0, 320);
  if (!(await overLimit(request, "reset", "forgot"))) {
    const r = email.trim() ? await users.resetLinkForEmail(email) : null;
    // Only a saved public address goes in the email; without one the link goes to the log, built from this request.
    const trusted = await mailLinkBase();
    if (r)
      await systemMail({
        to: r.email,
        subject: "Reset your Recruited password",
        text: `Open this to set a new password. It works once, for ${r.minutes} minutes:\n\n${trusted ?? (await baseUrl())}${users.resetPath(r.token)}\n\nIf you didn't ask for it, ignore this email.`,
        logOnly: trusted ? undefined : NO_ADDRESS,
      }).catch((e) => console.error("[forgot] mail failed", e));
  }
  return {
    ok: "If that address has an account, a reset link is on its way: by email when this instance has a mailbox connected, otherwise in the server's log. Claude can also give you one while it's connected.",
  };
}

/** Email a one-time sign-in link. Same answer whether or not the address has an account. */
export async function emailSignInLink(_: ActionState, form: FormData): Promise<ActionState> {
  const request = new Request("http://local/login/link", { headers: await headers() });
  const email = String(form.get("email") ?? "").slice(0, 320);
  if (email.trim() && !(await overLimit(request, "reset", "sign-in-link")))
    await signIn.sendSignInLink(email, await mailLinkBase()).catch((e) => console.error("[sign-in link] mail failed", e));
  return { ok: "If that address has an account, a sign-in link is on its way. It works once, for 20 minutes." };
}

/** Spend an emailed link. A button, not the GET, does it, so a mail scanner opening the link doesn't use it up. */
export async function redeemSignInLinkAction(_: ActionState, form: FormData): Promise<ActionState> {
  let user: Awaited<ReturnType<typeof signIn.redeemSignInLink>> | null = null;
  const r = await attempt(async () => {
    user = await signIn.redeemSignInLink(String(form.get("token") ?? ""));
  });
  if (r?.error || !user) return r;
  return completeSignIn(user);
}

export async function setGoogleSignInAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { person } = await seated({ owner: true });
  const off = form.get("off") === "1";
  return attempt(async () => {
    await signIn.setGoogleSignIn(person.id, off ? { clientId: "", clientSecret: "" } : { clientId: String(form.get("clientId") ?? ""), clientSecret: String(form.get("clientSecret") ?? "") }, await baseUrl());
    revalidatePath("/settings");
  }, off ? "Google sign-in is off." : "Google sign-in is on. The sign-in page shows the button now.");
}

export async function deleteWorkspaceAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ owner: true });
  let empty = false;
  const r = await attempt(async () => {
    empty = (await users.deleteWorkspace(userId, { confirm: String(form.get("confirm") ?? "") })).instanceEmpty === true;
  });
  if (r?.error) return r;
  await destroySession();
  redirect(empty ? "/setup" : "/login");
}

export async function resetPassword(_: ActionState, form: FormData): Promise<ActionState> {
  const password = String(form.get("password") ?? "");
  if (password !== String(form.get("confirm") ?? "")) return { error: "The two passwords don't match." };
  let userId = "";
  const r = await attempt(async () => {
    userId = (await users.resetPassword(String(form.get("token") ?? ""), password)).userId;
  });
  if (r?.error) return r;
  // A reset link proves the email, not the phone: someone with two-factor on still gives a code.
  const status = await twoFactor.twoFactorStatus(userId);
  if (status.on) {
    const c = await twoFactor.startChallenge(userId);
    await setChallengeCookie(c.token, c.minutes);
    redirect("/login/code");
  }
  await createSession(userId);
  redirect("/jobs");
}

export async function setSpamCheck(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ owner: true });
  const off = form.get("off") === "1";
  const r = await attempt(async () => {
    await settings.setTurnstile(userId, off ? { siteKey: "", secretKey: "" } : { siteKey: String(form.get("siteKey") ?? ""), secretKey: String(form.get("secretKey") ?? "") });
  }, off ? "Turned off." : "Turned on. Open an apply page to see the check.");
  revalidatePath("/settings");
  return r;
}

export async function setSleepWhenIdleAction(_: ActionState, form: FormData): Promise<ActionState> {
  const person = await requireUser();
  const on = form.get("on") === "1";
  const r = await attempt(async () => {
    await settings.setSleepWhenIdle(person.id, on);
  }, on ? "On. Turn on your host's sleep setting too (Serverless on Railway)." : "Off. The background jobs run every five minutes again.");
  revalidatePath("/settings");
  return r;
}

export async function logout() {
  await destroySession();
  redirect("/login");
}

/** Sign this person out of every browser but the one they're using. */
export async function signOutOthersAction(_: ActionState): Promise<ActionState> {
  const person = await requireUser();
  const { ended } = await users.signOutOthers(person.id, await currentSessionHash());
  revalidatePath("/settings");
  return { ok: ended ? `Signed out of ${ended} other session${ended === 1 ? "" : "s"}.` : "There were no other sessions." };
}

export async function createJob(_: ActionState, form: FormData): Promise<ActionState> {
  const s = await seated({ full: true });
  const { userId } = s;
  let id = "";
  const r = await attempt(async () => {
    const text = (k: string) => String(form.get(k) ?? "").trim();
    const money = (k: string) => {
      const v = text(k).replace(/[, ]/g, "");
      if (!v) return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) throw new UserError("Pay is a number, like 800 or 1,200.");
      return n;
    };
    const input = {
      title: text("title"),
      description: text("description"),
      employmentType: text("employmentType") || undefined,
      workplace: text("workplace") || undefined,
      location: text("location"),
      salaryMin: money("salaryMin"),
      salaryMax: money("salaryMax"),
      salaryCurrency: text("salaryCurrency") || undefined,
      salaryPeriod: text("salaryPeriod") || undefined,
      planLineId: text("planLineId") || undefined,
    };
    const starter = text("starter");
    id = starter ? (await starters.createFromStarter(userId, starter, input)).job.id : (await jobs.createJob(userId, input, actorFor(s))).id;
  });
  if (r?.error) return r;
  redirect(`/jobs/${id}`);
}

export type LaunchResult = { error?: string; job?: { id: string; title: string }; applyUrl?: string; listings?: { id: string; board: string; name: string; postUrl: string }[] };

/** The setup wizard's last step: a starter role, open, with its careers apply link live. See launchRole. */
export async function launchRoleAction(form: FormData): Promise<LaunchResult> {
  const { userId } = await seated({ full: true });
  const text = (k: string) => String(form.get(k) ?? "").trim();
  const money = (k: string) => {
    const v = text(k).replace(/[, ]/g, "");
    if (!v) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new UserError("Pay is a number, like 800 or 1,200.");
    return n;
  };
  try {
    const made = await starters.launchRole(userId, {
      starter: text("starter"),
      companyName: text("companyName") || undefined,
      title: text("title") || undefined,
      employmentType: text("employmentType") || undefined,
      workplace: text("workplace") || undefined,
      location: text("location"),
      salaryMin: money("salaryMin"),
      salaryMax: money("salaryMax"),
      salaryCurrency: text("salaryCurrency") || undefined,
      salaryPeriod: text("salaryPeriod") || undefined,
      hours: text("hours"),
      boards: form.getAll("boards").map(String),
    });
    const origin = await baseUrl();
    const careers = made.listings.find((l) => l.board === "careers")!;
    revalidatePath("/jobs");
    return {
      job: made.job,
      applyUrl: `${origin}${listings.applyPath(careers.slug)}`,
      listings: made.listings
        .filter((l) => l.board !== "careers")
        .map((l) => ({ id: l.id, board: l.board, name: boardByKey(l.board)?.name ?? l.board, postUrl: boardByKey(l.board)?.postUrl ?? "" })),
    };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

export async function setJobStatus(jobId: string, status: JobStatus) {
  const s = await seated({ full: true });
  await jobs.updateJob(s.userId, jobId, { status }, actorFor(s));
  revalidatePath(`/jobs/${jobId}`);
}

/** The job's interview kits, from the editor's plain text. Replaces them whole. */
export async function saveKitsAction(jobId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ full: true, jobId });
  const r = await attempt(() => jobs.updateJob(userId, jobId, { kits: parseKitText(String(form.get("kits") ?? "")) }).then(() => {}), "Kits saved.");
  revalidatePath(`/jobs/${jobId}`);
  return r;
}

export async function setEvergreen(jobId: string, evergreen: boolean) {
  const { userId } = await seated({ full: true, jobId });
  await jobs.updateJob(userId, jobId, { evergreen });
  revalidatePath(`/jobs/${jobId}`);
}

export async function setDemographicsSurvey(jobId: string, on: boolean) {
  const { userId } = await seated({ full: true, jobId });
  await jobs.updateJob(userId, jobId, { demographicsSurvey: on });
  revalidatePath(`/jobs/${jobId}`);
}

/** Duplicate a job from its page and open the copy, a draft with draft listings and nobody in it. */
export async function duplicateJobAction(jobId: string) {
  const { userId } = await seated({ full: true, jobId });
  const made = await jobs.duplicateJob(userId, jobId);
  revalidatePath("/jobs");
  redirect(`/jobs/${made.job.id}`);
}

/** Make a listing from the job page: a board, the words, and optionally live straight away. */
export async function createListingAction(jobId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ full: true, jobId });
  return attempt(async () => {
    await listings.createListing(userId, {
      jobId,
      board: String(form.get("board") ?? ""),
      title: String(form.get("title") ?? ""),
      body: String(form.get("body") ?? ""),
      status: form.get("live") ? "LIVE" : "DRAFT",
    });
    revalidatePath(`/jobs/${jobId}`);
  }, "Made. Copy the text and the apply link from its card.");
}

export async function setListingStatus(listingId: string, status: ListingStatus) {
  const { userId } = await seated({ full: true });
  const l = await listings.updateListing(userId, listingId, { status });
  revalidatePath(`/jobs/${l.jobId}`);
}

/** "I posted it": mark a listing live, with its address on the board when the person pastes it. */
export async function markListingPosted(listingId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ full: true });
  const url = String(form.get("url") ?? "").trim();
  let jobId = "";
  const r = await attempt(async () => {
    jobId = (await listings.updateListing(userId, listingId, { status: "LIVE", ...(url ? { externalUrl: url } : {}) })).jobId;
  }, "Marked live.");
  if (jobId) revalidatePath(`/jobs/${jobId}`);
  return r;
}

/** Add a past applicant to this job from the job page's talent pool. Nothing is sent. */
export async function addFromPoolAction(jobId: string, pastApplicationId: string, _: ActionState, _form: FormData): Promise<ActionState> {
  const { userId } = await seated({ tool: "talent_pool", jobId, applicationId: pastApplicationId });
  const r = await attempt(async () => {
    await applications.addFromPool(userId, jobId, pastApplicationId, "app");
  }, "Added to this job.");
  revalidatePath(`/jobs/${jobId}`);
  return r;
}

/** Fold another applicant into this one, from the applicant page's "Worth a closer look". */
export async function mergeApplicantsAction(keepApplicationId: string, duplicateApplicationId: string, _: ActionState, _form: FormData): Promise<ActionState> {
  const { userId, person } = await seated({ tool: "merge_applicants", applicationId: keepApplicationId });
  await seated({ tool: "merge_applicants", applicationId: duplicateApplicationId });
  const r = await attempt(async () => {
    await applications.mergeApplicants(userId, keepApplicationId, duplicateApplicationId, { writtenBy: "app", authorId: person.id });
  }, "Merged.");
  revalidatePath(`/applications/${keepApplicationId}`);
  return r;
}

/** Blind review on or off, for this browser. A display preference: a cookie, no tool. */
export async function setBlindReview(on: boolean) {
  await requireSeat();
  const jar = await cookies();
  if (on) jar.set(BLIND_COOKIE, "1", { path: "/", httpOnly: true, sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  else jar.delete(BLIND_COOKIE);
  revalidatePath("/", "layout");
}

/** Move to a stage, or to one of the job's own steps by id (the board and the applicant page pass the step). */
export async function moveStage(applicationId: string, stage: Stage | undefined, step?: string) {
  const { userId } = await seated({ tool: "move_stage", applicationId });
  const a = await applications.moveStage(userId, applicationId, stage, step);
  revalidatePath(`/applications/${applicationId}`);
  revalidatePath(`/jobs/${a.jobId}`);
}

/**
 * Save a form from the job page's editor: the job's application form (made on
 * first save when formId is null) or one of its screening forms. The questions
 * replace what was there, as update_form does.
 */
export async function saveFormAction(jobId: string, formId: string | null, questions: unknown): Promise<ActionState> {
  const s = await seated({ full: true, jobId });
  return attempt(async () => {
    if (formId) {
      const f = await forms.requireForm(s.userId, formId);
      if (f.jobId !== jobId) throw new UserError("That form belongs to another job.");
      await forms.replaceFormQuestions(s.userId, formId, questions);
    } else {
      await forms.setApplicationForm(s.userId, jobId, questions);
    }
    revalidatePath(`/jobs/${jobId}`);
  }, "Saved. The apply page asks this now.");
}

/** Replace a job's own stages from the job page's editor. */
export async function setJobStepsAction(jobId: string, steps: { id?: string; label: string; stage: string }[]): Promise<ActionState> {
  const { userId } = await seated({ full: true, jobId });
  return attempt(async () => {
    await jobs.setJobSteps(userId, jobId, steps);
    revalidatePath(`/jobs/${jobId}`);
  }, "Saved.");
}

/** The Applicants page's bar: move everyone ticked. A hiring manager may, for applicants on their jobs. */
type Was<T> = { id: string; was: T }[];
export type BulkState<T> = { error?: string; ok?: string; was?: Was<T> } | undefined;
type StageWas = { stage: Stage; step: string | null };
type TierWas = { tier: Tier | null; reason: string; by: string };

async function bulk<T>(fn: () => Promise<{ ok: string; was?: Was<T> }>): Promise<BulkState<T>> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

/** Move the ticked applicants. Returns where each was, for Undo. */
export async function bulkMoveAction(ids: string[], stage: Stage): Promise<BulkState<StageWas>> {
  const { userId, seat } = await seated({ tool: "move_stage" });
  for (const applicationId of ids) await team.reach(seat, { applicationId });
  const r = await bulk(async () => {
    const moved = await applications.moveMany(userId, ids, stage);
    for (const jobId of new Set(moved.map((m) => m.jobId))) revalidatePath(`/jobs/${jobId}`);
    return { ok: `Moved ${moved.length}.`, was: moved.map((m) => ({ id: m.id, was: m.was })) };
  });
  revalidatePath("/applications");
  return r;
}

/** Undo a bulk move: each back on the stage and step it was on. */
export async function bulkUndoMoveAction(was: Was<StageWas>) {
  const { userId, seat } = await seated({ tool: "move_stage" });
  for (const w of was) await team.reach(seat, { applicationId: w.id });
  await applications.restoreStages(userId, was.map((w) => ({ id: w.id, stage: w.was.stage, step: w.was.step })));
  revalidatePath("/applications");
}

/** Decide one tier for the ticked applicants. Returns what each had, for Undo. */
export async function bulkTierAction(ids: string[], tier: Tier | null): Promise<BulkState<TierWas>> {
  const { userId, seat } = await seated({ tool: "set_tier" });
  for (const applicationId of ids) await team.reach(seat, { applicationId });
  const r = await bulk(async () => {
    const set = await applications.setTierMany(userId, ids, tier, "", "app");
    return { ok: tier ? `${set.length} set to ${tier} tier.` : `Cleared ${set.length} tiers.`, was: set.map((x) => ({ id: x.id, was: x.was })) };
  });
  revalidatePath("/applications");
  return r;
}

export async function bulkUndoTierAction(was: Was<TierWas>) {
  const { userId, seat } = await seated({ tool: "set_tier" });
  for (const w of was) await team.reach(seat, { applicationId: w.id });
  await applications.restoreTiers(userId, was);
  revalidatePath("/applications");
}

/** Archive the ticked applicants, or bring them back (Undo). Owners and recruiters, as with the tool. */
export async function bulkArchiveAction(ids: string[], restore = false): Promise<BulkState<null>> {
  const { userId } = await seated({ tool: "archive_applications" });
  const r = await bulk<null>(async () => {
    const done = await applications.archiveMany(userId, ids, restore);
    for (const jobId of new Set(done.map((m) => m.jobId))) revalidatePath(`/jobs/${jobId}`);
    return { ok: restore ? `Brought back ${done.length}.` : `Archived ${done.length}.` };
  });
  revalidatePath("/applications");
  return r;
}

export type BulkDraftState = { error?: string; drafted?: { messageId: string; name: string }[]; skipped?: string[] } | undefined;

/** One message to everyone ticked, saved as a draft each. Sends nothing. */
export async function bulkDraftAction(ids: string[], input: { kind: string; subject: string; body: string }): Promise<BulkDraftState> {
  const { userId } = await seated({ full: true });
  try {
    const r = await messages.draftMany(userId, { applicationIds: ids, ...input, dryRun: false, writtenBy: "app", baseUrl: await baseUrl() });
    if (r.dryRun) return undefined;
    for (const id of ids) revalidatePath(`/applications/${id}`);
    return { drafted: r.applicants.map((a) => ({ messageId: a.messageId, name: a.name })), skipped: r.skipped.map((x) => x.name) };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

/** Send the drafts just saved, after the person pressed Send on them. */
export async function bulkSendAction(messageIds: string[]): Promise<ActionState> {
  const { userId } = await seated({ full: true });
  try {
    const r = await mailbox.sendMany(userId, messageIds);
    revalidatePath("/applications");
    return r.failed ? { error: `Sent ${r.sent}. ${r.failed} didn't go: ${r.results.find((x) => !x.sent)?.error ?? ""}` } : { ok: `Sent ${r.sent}.` };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

export async function addNote(_: ActionState, form: FormData): Promise<ActionState> {
  const id = String(form.get("applicationId") ?? "");
  const r = await attempt(async () => {
    const { userId, person } = await seated({ applicationId: id });
    await applications.addNote(userId, id, String(form.get("body") ?? ""), "app", person.id);
  });
  revalidatePath(`/applications/${id}`);
  return r;
}

export async function saveAccount(_: ActionState, form: FormData): Promise<ActionState> {
  const { person, seat, userId } = await requireSeat();
  // Each settings card posts only its own fields; a field that isn't in the form is left alone.
  const opt = (k: string) => (form.has(k) ? String(form.get(k) ?? "") : undefined);
  const company = ["companyName", "companyAbout", "companyWebsite", "careersSlug", "retentionMonths", "privacyEmail", "publicAddress", "publicTheme"].some((k) => form.has(k));
  return attempt(async () => {
    // Your own account: name, email, password.
    const password = opt("password") || undefined;
    await updateAccount(person.id, { name: opt("name"), email: opt("email"), password, currentPassword: opt("currentPassword") });
    // A new password ends every other sign-in, so whoever had the old one is out too.
    if (password) await users.signOutOthers(person.id, await currentSessionHash());
    if (company) {
      // The workspace's company profile and privacy settings: the owner's.
      team.requireOwner(seat);
      await updateAccount(userId, {
        companyName: opt("companyName"),
        companyAbout: opt("companyAbout"),
        companyWebsite: opt("companyWebsite"),
        careersSlug: opt("careersSlug"),
        publicTheme: opt("publicTheme"),
      });
      if (form.has("publicAddress")) await settings.setPublicAddress(person.id, String(form.get("publicAddress") ?? ""));
      if (form.has("retentionMonths") || form.has("privacyEmail"))
        await privacy.setRetention(userId, {
          months: form.has("retentionMonths") ? Number(form.get("retentionMonths")) : undefined,
          privacyEmail: opt("privacyEmail"),
        });
    }
    revalidatePath("/settings");
  }, "Saved.");
}

/** A link for the browser extension, shown once. Making one replaces the last. */
export async function extensionLinkAction(): Promise<{ url: string }> {
  const { person } = await requireSeat();
  const c = await connections.extensionConnection(person.id);
  return { url: `${await baseUrl()}${connections.mcpPath(c.token)}` };
}

/** Make a new URL for your connection and hand it back, once: only its hash is kept. The old URL stops working. */
export async function rotateConnection(connectionId: string): Promise<{ url: string }> {
  const { person } = await requireSeat();
  const c = await connections.rotateConnection(person.id, connectionId);
  return { url: `${await baseUrl()}${connections.mcpPath(c.token)}` };
}

export async function setTier(applicationId: string, tier: Tier | null) {
  const { userId } = await seated({ applicationId });
  const a = await applications.setTier(userId, applicationId, tier, "", "app");
  revalidatePath(`/applications/${applicationId}`);
  revalidatePath(`/jobs/${a.jobId}`);
}

export async function restoreTierAction(applicationId: string, was: { tier: Tier | null; reason: string; by: string }) {
  const { userId } = await seated({ applicationId });
  const a = await applications.restoreTier(userId, applicationId, was);
  revalidatePath(`/applications/${applicationId}`);
  revalidatePath(`/jobs/${a.jobId}`);
}

export async function acceptProposal(applicationId: string) {
  const { userId } = await seated({ applicationId });
  const a = await applications.acceptProposal(userId, applicationId);
  revalidatePath(`/applications/${applicationId}`);
  revalidatePath(`/jobs/${a.jobId}`);
}

export async function saveMessageDraft(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ full: true });
  const id = String(form.get("applicationId") ?? "");
  const r = await attempt(
    () =>
      messages
        .saveMessage(userId, {
          applicationId: id,
          kind: String(form.get("kind") ?? "OTHER"),
          subject: String(form.get("subject") ?? ""),
          body: String(form.get("body") ?? ""),
          writtenBy: "app",
          channel: String(form.get("channel") ?? "email"),
        })
        .then(() => {}),
    "Saved as a draft.",
  );
  revalidatePath(`/applications/${id}`);
  return r;
}

/** Draft a message to one applicant from a saved template. Sends nothing. */
export async function draftFromTemplateAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ full: true });
  const id = String(form.get("applicationId") ?? "");
  const r = await attempt(async () => {
    const out = await messages.draftMany(userId, {
      applicationIds: [id],
      templateId: String(form.get("templateId") ?? ""),
      dryRun: false,
      writtenBy: "app",
      baseUrl: await baseUrl(),
    });
    if (!out.dryRun && out.skipped.length) throw new UserError("There's already an unsent draft of that kind below. Send or delete it first.");
  }, "Drafted from the template. Read it, then send.");
  revalidatePath(`/applications/${id}`);
  return r;
}

/** Add or change a template, from Settings. */
export async function saveTemplateAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ full: true });
  const id = String(form.get("templateId") ?? "") || undefined;
  const r = await attempt(
    () =>
      templates
        .saveTemplate(userId, {
          id,
          name: String(form.get("name") ?? ""),
          kind: String(form.get("kind") ?? ""),
          subject: String(form.get("subject") ?? ""),
          body: String(form.get("body") ?? ""),
        })
        .then(() => {}),
    id ? "Saved." : "Template added.",
  );
  revalidatePath("/settings");
  return r;
}

export async function deleteTemplateAction(templateId: string) {
  const { userId } = await seated({ full: true });
  await templates.deleteTemplate(userId, templateId);
  revalidatePath("/settings");
}

export async function addStarterTemplatesAction() {
  const { userId } = await seated({ full: true });
  await templates.addStarterTemplates(userId);
  revalidatePath("/settings");
}

export async function markMessageSent(messageId: string) {
  const { userId } = await seated({ full: true });
  const m = await messages.updateMessage(userId, messageId, { status: "SENT" });
  revalidatePath(`/applications/${m.applicationId}`);
}

/** The Send button on a draft. The click is the person's yes. */
export async function sendMessageAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ full: true });
  const id = String(form.get("messageId") ?? "");
  const r = await attempt(() => mailbox.sendMessage(userId, id).then(() => {}), "Sent.");
  revalidatePath(`/applications/${String(form.get("applicationId") ?? "")}`);
  return r;
}

/** Send a draft at 9:00 the applicant's time, or take it off the schedule. The person pressed it after reading the draft. */
export async function scheduleMessageAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ full: true });
  const id = String(form.get("messageId") ?? "");
  const cancel = form.get("cancel") === "1";
  const r = await attempt(() => mailbox.scheduleSend(userId, id, cancel ? null : "morning").then(() => {}), cancel ? "It won't go by itself now." : "Scheduled.");
  revalidatePath(`/applications/${String(form.get("applicationId") ?? "")}`);
  return r;
}

export async function connectMailboxAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ owner: true });
  const siteUrl = await baseUrl();
  const r = await attempt(
    () =>
      mailbox
        .connectMailbox(userId, {
          host: String(form.get("host") ?? ""),
          port: Number(form.get("port")) || undefined,
          security: String(form.get("security") ?? "starttls"),
          username: String(form.get("username") ?? ""),
          password: String(form.get("password") ?? "") || undefined,
          fromEmail: String(form.get("fromEmail") ?? ""),
          fromName: String(form.get("fromName") ?? ""),
          siteUrl,
        })
        .then(() => {}),
    "Signed in and saved. Receipts go out from this address now.",
  );
  revalidatePath("/settings");
  return r;
}

/** Delete everything about one applicant. The typed name is the confirmation. */
export async function deleteApplicantAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ owner: true });
  const id = String(form.get("applicationId") ?? "");
  const r = await attempt(async () => {
    const preview = await privacy.deleteApplicantData(userId, { applicationId: id }, true);
    if (!preview.wouldDelete || String(form.get("confirm") ?? "").trim().toLowerCase() !== preview.wouldDelete.name.trim().toLowerCase())
      throw new UserError("Type their name exactly as shown to confirm.");
    await privacy.deleteApplicantData(userId, { applicationId: id }, false);
  });
  if (r?.error) return r;
  redirect("/applications");
}

export async function setOffsiteBackupAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ owner: true });
  const r = await attempt(
    () =>
      offsite
        .setOffsiteBackup(userId, {
          endpoint: String(form.get("endpoint") ?? ""),
          region: String(form.get("region") ?? ""),
          bucket: String(form.get("bucket") ?? ""),
          prefix: String(form.get("prefix") ?? ""),
          accessKeyId: String(form.get("accessKeyId") ?? ""),
          secretAccessKey: String(form.get("secretAccessKey") ?? "") || undefined,
        })
        .then(() => {}),
    "A test file uploaded and the settings are saved. The first backup goes up within the hour.",
  );
  revalidatePath("/settings");
  return r;
}

export async function runOffsiteBackupAction(_: ActionState): Promise<ActionState> {
  const { userId } = await seated({ owner: true });
  const r = await attempt(() => offsite.runOffsiteBackup(userId).then(() => {}), "Uploaded.");
  revalidatePath("/settings");
  return r;
}

export async function removeOffsiteBackupAction() {
  const { userId } = await seated({ owner: true });
  await offsite.removeOffsiteBackup(userId);
  revalidatePath("/settings");
}

export async function disconnectMailboxAction() {
  const { userId } = await seated({ owner: true });
  await mailbox.disconnectMailbox(userId);
  revalidatePath("/settings");
}

export async function saveReceiptAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ owner: true });
  const siteUrl = await baseUrl();
  const r = await attempt(
    () =>
      mailbox
        .setReceipt(userId, {
          on: form.get("on") === "on",
          reminders: form.get("reminders") === "on",
          subject: String(form.get("subject") ?? ""),
          body: String(form.get("body") ?? ""),
          siteUrl,
        })
        .then(() => {}),
    "Saved.",
  );
  revalidatePath("/settings");
  return r;
}

/** Read applicants' replies from the mailbox's inbox, or stop. Owner-only, like the mailbox. */
export async function saveRepliesAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ owner: true });
  const host = String(form.get("host") ?? "").trim();
  const port = Number(form.get("port") || 993);
  const r = await attempt(
    () => (host ? replies.setReplies(userId, { host, port }) : replies.setReplies(userId, { on: false })),
    host ? "Signed in to the inbox. Replies are checked every fifteen minutes." : "Stopped.",
  );
  revalidatePath("/settings");
  return r;
}

/** Your own daily brief email: on or off, the hour, your time zone (sent by the browser). */
export async function saveBriefEmailAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { person } = await seated();
  const r = await attempt(
    () =>
      briefMail
        .setBriefEmail(person.id, { on: form.get("on") === "on", hour: Number(form.get("hour") ?? 8), timeZone: String(form.get("timeZone") ?? "") })
        .then(() => {}),
    "Saved.",
  );
  revalidatePath("/settings");
  return r;
}

export async function addWebhookAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ owner: true });
  const r = await attempt(
    () => notifyData.addWebhook(userId, { url: String(form.get("url") ?? ""), events: form.getAll("events").map(String) }).then(() => {}),
    "Added. Send a test to check it.",
  );
  revalidatePath("/settings");
  return r;
}

export async function updateWebhookAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ owner: true });
  const r = await attempt(() => notifyData.updateWebhook(userId, id, { events: form.getAll("events").map(String) }).then(() => {}), "Saved.");
  revalidatePath("/settings");
  return r;
}

export async function removeWebhookAction(id: string) {
  const { userId } = await seated({ owner: true });
  await notifyData.removeWebhook(userId, id);
  revalidatePath("/settings");
}

export async function testWebhookAction(id: string, _: ActionState): Promise<ActionState> {
  const { userId } = await seated({ owner: true });
  const r = await notifyData.testWebhook(userId, id);
  revalidatePath("/settings");
  return r.ok ? { ok: `Sent. It answered ${r.status}.` } : { error: r.error || `It answered ${r.status}.` };
}

export async function deleteMessageDraft(applicationId: string, messageId: string) {
  const { userId } = await seated({ full: true });
  await messages.deleteDraft(userId, messageId);
  revalidatePath(`/applications/${applicationId}`);
}

export type ImportResult = Awaited<ReturnType<typeof imports.importApplicants>>;

/** Preview (dryRun) or run an import from the job page. Returns the same report the tool does. */
export async function importApplicantsAction(input: {
  jobId: string;
  csv: string;
  listingId?: string;
  dryRun: boolean;
}): Promise<{ error?: string; result?: ImportResult }> {
  const { userId } = await seated({ full: true });
  try {
    const result = await imports.importApplicants(userId, {
      jobId: input.jobId,
      csv: input.csv,
      listingId: input.listingId || undefined,
      dryRun: input.dryRun,
      writtenBy: "app",
    });
    if (!input.dryRun) revalidatePath(`/jobs/${input.jobId}`);
    return { result };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

const field = (form: FormData, k: string) => {
  const v = form.get(k);
  return typeof v === "string" && v.trim() !== "" ? v : undefined;
};

export async function addInterviewAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = String(form.get("applicationId") ?? "");
  const { userId } = await seated({ applicationId: id });
  const r = await attempt(
    () =>
      interviews
        .addInterview(userId, id, {
          title: field(form, "title"),
          format: field(form, "format"),
          scheduledAt: field(form, "scheduledAt"),
          durationMin: field(form, "durationMin") ? Number(field(form, "durationMin")) : undefined,
          interviewers: field(form, "interviewers"),
          location: field(form, "location"),
          memberIds: form.has("memberId") ? form.getAll("memberId").map(String) : undefined,
        })
        .then(() => {}),
  );
  revalidatePath(`/applications/${id}`);
  return r;
}

export async function setInterviewStatus(applicationId: string, interviewId: string, status: string) {
  const { userId } = await seated({ interviewId });
  await interviews.updateInterview(userId, interviewId, { status });
  revalidatePath(`/applications/${applicationId}`);
}

/** Make an interviewer's scorecard link; the message carries the link to copy. */
export async function scorecardLinkAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const interviewId = String(form.get("interviewId") ?? "");
    const { userId } = await seated({ interviewId });
    const l = await interviews.scorecardLink(userId, interviewId, String(form.get("interviewer") ?? ""));
    return { ok: `${await baseUrl()}${l.path}` };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

export async function addScorecardAction(_: ActionState, form: FormData): Promise<ActionState> {
  const appId = String(form.get("applicationId") ?? "");
  const interviewId = String(form.get("interviewId") ?? "");
  const { userId, seat, person } = await seated({ interviewId });
  const given = String(form.get("interviewer") ?? "").trim();
  const own = seat.panelId || !given || given.toLowerCase() === (person.name || person.email).toLowerCase();
  const r = await attempt(
    () =>
      interviews
        .addScorecard(userId, interviewId, {
          // Your own card counts toward the panel's debrief; one written for someone else doesn't.
          memberId: own ? person.id : undefined,
          interviewer: seat.panelId || !given ? person.name || person.email : given,
          recommendation: String(form.get("recommendation") ?? ""),
          summary: field(form, "summary"),
          writtenBy: "app",
        })
        .then(() => {}),
  );
  revalidatePath(`/applications/${appId}`);
  return r;
}

export async function recordOfferAction(_: ActionState, form: FormData): Promise<ActionState> {
  const s = await seated({ full: true });
  const { userId } = s;
  const id = String(form.get("applicationId") ?? "");
  const r = await attempt(
    () =>
      interviews
        .recordOffer(userId, id, {
          title: field(form, "title"),
          payAmount: field(form, "payAmount") ? Number(String(field(form, "payAmount")).replace(/[^0-9]/g, "")) : undefined,
          payCurrency: field(form, "payCurrency"),
          payPeriod: field(form, "payPeriod"),
          startDate: field(form, "startDate"),
          hours: field(form, "hours"),
          terms: field(form, "terms"),
          respondBy: field(form, "respondBy"),
        }, actorFor(s))
        .then(() => {}),
    "Saved as a new version.",
  );
  revalidatePath(`/applications/${id}`);
  return r;
}

export async function setOfferStatusAction(applicationId: string, offerId: string, status: string) {
  const s = await seated({ full: true });
  await interviews.setOfferStatus(s.userId, offerId, status, actorFor(s));
  revalidatePath(`/applications/${applicationId}`);
}

/** No-show: mark it and offer fresh times on a new round. Sends nothing. */
export async function rebookAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = String(form.get("applicationId") ?? "");
  const times = form.getAll("slot").map(String).filter(Boolean);
  const r = await attempt(async () => {
    if (!times.length) throw new UserError("Pick at least one time.");
    const interviewId = String(form.get("interviewId") ?? "");
    const { userId } = await seated({ interviewId });
    await interviews.rebookNoShow(userId, interviewId, times);
  }, "Marked as a no-show, with a new round and a fresh booking link. Send it to them when you're ready.");
  revalidatePath(`/applications/${id}`);
  return r;
}

export async function debriefCallAction(_: ActionState, form: FormData): Promise<ActionState> {
  const applicationId = String(form.get("applicationId") ?? "");
  const { userId, person } = await seated({ applicationId, tool: "debrief" });
  const r = await attempt(
    () => interviews.debrief(userId, applicationId, person.id, { call: String(form.get("call") ?? ""), reason: String(form.get("reason") ?? ""), by: person.name || person.email }).then(() => {}),
    "The call is recorded.",
  );
  revalidatePath(`/applications/${applicationId}`);
  return r;
}

export async function checkInAction(_: ActionState, form: FormData): Promise<ActionState> {
  const applicationId = String(form.get("applicationId") ?? "");
  const { userId } = await seated({ applicationId, tool: "record_check_in" });
  const r = await attempt(
    () => checkins.recordCheckIn(userId, applicationId, { day: Number(form.get("day")), outcome: String(form.get("outcome") ?? ""), note: String(form.get("note") ?? "") }).then(() => {}),
    "Check-in saved.",
  );
  revalidatePath(`/applications/${applicationId}`);
  return r;
}

export async function savePlanLineAction(_: ActionState, form: FormData): Promise<ActionState> {
  const s = await seated({ full: true });
  const text = (k: string) => String(form.get(k) ?? "").trim();
  let waits = false;
  const r = await attempt(async () => {
    const budget = text("budget").replace(/[, ]/g, "");
    if (budget && !/^\d+$/.test(budget)) throw new UserError("Budget is a whole number, like 60000.");
    const res = await plan.savePlanLines(
      s.userId,
      [
        {
          id: text("id") || undefined,
          title: text("hire"),
          team: text("team"),
          quarter: text("quarter"),
          targetStart: text("targetStart") || null,
          budget: budget ? Number(budget) : null,
          currency: text("currency") || undefined,
          period: text("period") || undefined,
          headcount: text("headcount") ? Number(text("headcount")) : undefined,
          notes: text("notes"),
        },
      ],
      actorFor(s),
    );
    waits = res.waitingForApproval.length > 0;
  }, "Saved to the plan.");
  revalidatePath("/jobs");
  return waits ? { ok: "Added. It waits for the owner's sign-off before it joins the plan." } : r;
}

export async function setPlanLineStatusAction(id: string, status: "PLANNED" | "DROPPED") {
  const s = await seated({ full: true });
  await plan.savePlanLines(s.userId, [{ id, status }], actorFor(s));
  revalidatePath("/jobs");
}

export async function decideApprovalAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { userId, person } = await seated({ owner: true });
  const approve = String(form.get("decision") ?? "") === "approve";
  const r = await attempt(() => approvals.decideApproval(userId, person.name || person.email, id, approve, String(form.get("reason") ?? "")).then(() => {}), approve ? "Approved." : "Declined.");
  revalidatePath("/jobs");
  return r;
}

export async function setApprovalsAction(on: boolean) {
  const { userId } = await seated({ owner: true });
  await approvals.setApprovals(userId, on);
  revalidatePath("/settings");
}

export async function connectTextingAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ owner: true });
  const r = await attempt(
    () =>
      texting
        .setTexting(userId, {
          accountSid: String(form.get("accountSid") ?? ""),
          authToken: String(form.get("authToken") ?? ""),
          whatsappFrom: String(form.get("whatsappFrom") ?? ""),
          smsFrom: String(form.get("smsFrom") ?? ""),
        })
        .then(() => {}),
    "Connected. Drafts can now go by WhatsApp or SMS, still only when you press send.",
  );
  revalidatePath("/settings");
  return r;
}

export async function disconnectTextingAction() {
  const { userId } = await seated({ owner: true });
  await texting.setTexting(userId, { accountSid: "" });
  revalidatePath("/settings");
}

export async function toggleProbe(applicationId: string, index: number, asked: boolean) {
  const { userId } = await seated({ applicationId });
  await probes.markProbe(userId, applicationId, index, { asked });
  revalidatePath(`/applications/${applicationId}`);
}

export async function requestReferenceAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ full: true });
  const id = String(form.get("applicationId") ?? "");
  const r = await attempt(
    () =>
      references
        .requestReference(userId, id, { name: String(form.get("name") ?? ""), email: String(form.get("email") ?? ""), relation: String(form.get("relation") ?? "") })
        .then(() => {}),
    "Link ready. Copy it below and send it to them.",
  );
  revalidatePath(`/applications/${id}`);
  return r;
}

export async function deleteReferenceAction(applicationId: string, referenceId: string) {
  const { userId } = await seated({ full: true });
  await references.deleteReference(userId, referenceId);
  revalidatePath(`/applications/${applicationId}`);
}

export async function shareApplicantAction(applicationId: string, shared: boolean) {
  const { userId } = await seated({ full: true });
  await share.shareApplicant(userId, applicationId, shared);
  revalidatePath(`/applications/${applicationId}`);
}

export async function offerTimesAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = String(form.get("applicationId") ?? "");
  const times = form.getAll("slot").map(String).filter(Boolean);
  const r = await attempt(async () => {
    if (!times.length) throw new UserError("Pick at least one time.");
    const interviewId = String(form.get("interviewId") ?? "");
    const { userId } = await seated({ interviewId });
    await interviews.offerTimes(userId, interviewId, times);
  }, "Times offered. Send them the booking link.");
  revalidatePath(`/applications/${id}`);
  return r;
}

export async function closeOutAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ full: true });
  const jobId = String(form.get("jobId") ?? "");
  let drafted = 0;
  const r = await attempt(async () => {
    const out = await closeout.closeOutJob(userId, jobId, {
      subject: String(form.get("subject") ?? ""),
      body: String(form.get("body") ?? ""),
      moveToRejected: form.get("moveToRejected") === "on",
      closeJob: form.get("closeJob") === "on",
      writtenBy: "app",
    });
    drafted = out.drafted ?? 0;
  });
  revalidatePath(`/jobs/${jobId}`);
  return r ?? { ok: drafted ? `${drafted} draft${drafted === 1 ? "" : "s"} saved. Each is waiting on the applicant's page to send.` : "Everyone has already heard back." };
}

export async function loadSampleAction() {
  const { userId } = await seated({ owner: true });
  const r = await attempt(() => sample.loadSampleWorkspace(userId).then(() => {}));
  if (r?.error) return;
  revalidatePath("/jobs");
  revalidatePath("/settings");
}

export async function wipeSampleAction() {
  const { userId } = await seated({ owner: true });
  await sample.wipeSampleWorkspace(userId);
  revalidatePath("/jobs");
  revalidatePath("/settings");
  revalidatePath("/applications");
}

// ---------------------------------------------------------------------------
// The team
// ---------------------------------------------------------------------------

/** Make an invite link; the message carries the link to copy. Owner only. */
export async function inviteTeammateAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const { userId } = await seated({ owner: true });
    const i = await team.inviteTeammate(userId, {
      email: String(form.get("email") ?? ""),
      name: String(form.get("name") ?? ""),
      role: String(form.get("role") ?? ""),
      jobIds: form.getAll("jobId").map(String),
    });
    revalidatePath("/settings");
    return { ok: `${await baseUrl()}${i.path}` };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

export async function updateTeammateAction(_: ActionState, form: FormData): Promise<ActionState> {
  const r = await attempt(async () => {
    const { userId } = await seated({ owner: true });
    const role = String(form.get("role") ?? "");
    await team.updateTeammate(userId, String(form.get("memberId") ?? ""), { role, jobIds: role === "HIRING_MANAGER" ? form.getAll("jobId").map(String) : undefined });
  }, "Saved.");
  revalidatePath("/settings");
  return r;
}

export async function removeTeammateAction(memberId: string) {
  const { userId } = await seated({ owner: true });
  await team.updateTeammate(userId, memberId, { remove: true });
  revalidatePath("/settings");
}

export async function revokeInviteAction(inviteId: string) {
  const { userId } = await seated({ owner: true });
  await team.revokeInvite(userId, inviteId);
  revalidatePath("/settings");
}

/** The join page's form: make the teammate's account and sign them in. */
export async function acceptInviteAction(_: ActionState, form: FormData): Promise<ActionState> {
  const password = String(form.get("password") ?? "");
  if (password !== String(form.get("confirm") ?? "")) return { error: "The two passwords don't match." };
  let userId = "";
  const r = await attempt(async () => {
    userId = (await team.acceptInvite(String(form.get("token") ?? ""), { name: String(form.get("name") ?? ""), password })).userId;
  });
  if (r?.error) return r;
  await createSession(userId);
  redirect("/jobs");
}

/** An interviewer's "Write your scorecard": their own one-time scorecard page for this interview. */
export async function openMyScorecard(interviewId: string) {
  const { userId, person } = await seated({ interviewId });
  const l = await interviews.scorecardLink(userId, interviewId, person.name || person.email);
  redirect(l.path);
}

/** Hide or bring back the getting-started checklist on Jobs, for the signed-in person only. */
export async function dismissChecklistAction(dismissed: boolean) {
  const { person } = await requireSeat();
  await onboarding.setChecklistDismissed(person.id, dismissed);
  revalidatePath("/jobs");
  revalidatePath("/interviews");
}

/** What the quick switcher (Cmd+K) offers for what's typed: jobs and applicants this seat reaches. An interviewer gets none. */
export async function quickFindAction(query: string) {
  const { userId, seat } = await requireSeat();
  if (seat.panelId) return { jobs: [], applicants: [] };
  return find.quickFind(userId, String(query ?? ""), { jobIds: seat.jobIds });
}

/** Save the filters on Applicants as a named view, on the signed-in person's own account. */
export async function saveViewAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { person } = await requireSeat();
  return attempt(async () => {
    await views.saveView(person.id, String(form.get("name") ?? ""), String(form.get("query") ?? ""));
    revalidatePath("/applications");
  }, "Saved.");
}

export async function deleteViewAction(viewId: string) {
  const { person } = await requireSeat();
  await views.deleteView(person.id, viewId);
  revalidatePath("/applications");
}

/** Add someone to a job by hand, from the job page: the fields a person checked, and the pasted profile as a note if they kept it. */
export async function addApplicantAction(jobId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await seated({ tool: "add_applicant", jobId });
  const text = (k: string) => String(form.get(k) ?? "").trim();
  return attempt(async () => {
    const pasted = form.get("keep") ? text("pasted").slice(0, 10_000) : "";
    const a = await applications.addApplicant(userId, {
      jobId,
      name: text("name"),
      email: text("email"),
      phone: text("phone") || undefined,
      links: text("links").split(/\s+/).filter(Boolean).slice(0, 10),
      source: text("source") || "added by hand",
      listingId: text("listingId") || undefined,
      note: pasted ? `Pasted when they were added:\n\n${pasted}` : undefined,
      writtenBy: "app",
    });
    revalidatePath(`/jobs/${jobId}`);
    revalidatePath("/applications");
    redirect(`/applications/${a.id}`);
  });
}

/** Snooze one applicant from their page for a number of days, or wake them (days 0). */
export async function snoozeAction(applicationId: string, days: number) {
  const { userId } = await seated({ tool: "snooze_applicants", applicationId });
  const until = days > 0 ? new Date(Date.now() + days * 24 * 3600 * 1000) : null;
  await applications.snoozeMany(userId, [applicationId], until);
  revalidatePath(`/applications/${applicationId}`);
  revalidatePath("/jobs");
}

// ---------------------------------------------------------------------------
// Connecting Claude by signing in (OAuth). The request is checked again here,
// from the form, because the Allow screen is only a page.
// ---------------------------------------------------------------------------

export async function oauthAllowAction(form: FormData) {
  const person = await requireUser();
  // The same line the Allow screen draws: a workspace that requires two-factor sign-in hands out no connection before it's on.
  if (await twoFactor.mustSetUp(person)) redirect("/two-factor");
  const req = await oauth.checkAuthorize(new URLSearchParams(String(form.get("request") ?? "")));
  const code = await oauth.createCode(person.id, req);
  redirect(oauth.redirectBack(req, { code }));
}

export async function oauthDenyAction(form: FormData) {
  await requireUser();
  const req = await oauth.checkAuthorize(new URLSearchParams(String(form.get("request") ?? "")));
  redirect(oauth.redirectBack(req, { error: "access_denied", error_description: "The person chose not to connect." }));
}

/** Sign out one signed-in client (Claude on a device, say). It has to connect again. */
export async function disconnectConnectionAction(connectionId: string) {
  const person = await requireUser();
  await connections.deleteConnection(person.id, connectionId);
  revalidatePath("/settings");
}

/** Alerts on this device: the browser's subscription, saved for the signed-in person in their workspace. */
export async function subscribePushAction(sub: push.PushInput): Promise<{ error?: string; devices?: number }> {
  const { userId, person } = await requireSeat();
  try {
    const r = await push.subscribePush(userId, person.id, sub);
    revalidatePath("/settings");
    return { devices: r.devices.length };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

export async function unsubscribePushAction(endpoint?: string) {
  const { person } = await requireSeat();
  await push.unsubscribePush(person.id, endpoint);
  revalidatePath("/settings");
}

export async function pushPublicKeyAction() {
  await requireSeat();
  return push.pushPublicKey();
}

