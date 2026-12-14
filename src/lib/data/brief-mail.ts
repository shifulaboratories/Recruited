import type { Prisma, User } from "@prisma/client";
import { db } from "@/lib/db";
import { UserError } from "@/lib/data/errors";
import { recordError } from "@/lib/data/system";
import { publicAddress } from "@/lib/data/settings";
import { dailyBrief } from "@/lib/data/brief";
import { seatFor, type Seat } from "@/lib/data/team";
import { jobScope, seesEverything } from "@/lib/team";
import { readableTime, validTimeZone } from "@/lib/ics";
import { sendSmtp } from "@/lib/smtp";

/**
 * The daily brief by email: each person's own choice, sent to their own
 * address from the workspace's connected mailbox, once a local day at the hour
 * they picked. It goes to teammates, never to an applicant.
 *
 * Owners and recruiters get what daily_brief returns, in words. A hiring
 * manager or interviewer gets what their seat reaches: interviews in the next
 * two days and the ones still waiting for a scorecard. A day with nothing in
 * it sends nothing. It names applicants and jobs and links to the app, which
 * needs a sign-in; it carries no answers, email addresses or notes.
 *
 * The functions that take personId act on the person's own account, the way
 * a password change does; they never read another person's settings.
 */

const DAY = 86_400_000;

export async function getBriefEmail(personId: string) {
  const u = await db.user.findUnique({ where: { id: personId }, select: { briefEmail: true, briefHour: true, timeZone: true, briefSentOn: true, email: true } });
  if (!u) throw new UserError("That account doesn't exist.");
  return { on: u.briefEmail, hour: u.briefHour, timeZone: u.timeZone || "UTC", lastSentOn: u.briefSentOn || null, to: u.email };
}

export async function setBriefEmail(personId: string, input: { on?: boolean; hour?: number; timeZone?: string }) {
  const data: Prisma.UserUpdateInput = {};
  if (input.on !== undefined) data.briefEmail = input.on;
  if (input.hour !== undefined) {
    if (!Number.isInteger(input.hour) || input.hour < 0 || input.hour > 23) throw new UserError("hour is a whole number from 0 to 23, in the person's time zone.");
    data.briefHour = input.hour;
  }
  if (input.timeZone !== undefined) {
    const tz = input.timeZone === "" || input.timeZone === "UTC" ? "" : validTimeZone(input.timeZone);
    if (input.timeZone && input.timeZone !== "UTC" && !tz) throw new UserError(`"${input.timeZone}" isn't a time zone. Use an IANA name, e.g. America/Los_Angeles or Asia/Manila.`);
    data.timeZone = tz;
  }
  if (Object.keys(data).length) await db.user.update({ where: { id: personId }, data });
  return getBriefEmail(personId);
}

/** The date (YYYY-MM-DD) and hour (0-23) it is now where the person is. */
export function localNow(now: Date, timeZone: string) {
  let zone = timeZone || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    zone = "UTC";
  }
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24 };
}

/** Due when it's the chosen hour or up to two hours after it, and none went today. Turning it on at night doesn't send one that night. */
export function briefDue(now: Date, u: Pick<User, "briefHour" | "timeZone" | "briefSentOn">) {
  const local = localNow(now, u.timeZone);
  const late = (local.hour - u.briefHour + 24) % 24;
  return { due: late <= 2 && u.briefSentOn !== local.date, date: local.date };
}

type Line = string;
const who = (a: { candidate: string; job: string }) => `${a.candidate} (${a.job})`;
const section = (title: string, count: number, items: Line[], more = count - items.length) =>
  count ? [`${title}: ${count}`, ...items.map((i) => `  - ${i}`), ...(more > 0 ? [`  - and ${more} more`] : []), ""] : [];

/** The brief's text for one person, or null when nothing needs them. */
export async function briefText(seat: Seat, timeZone: string, now: Date, site: string): Promise<{ subject: string; text: string } | null> {
  const when = (d: Date | null) => (d ? readableTime(d, timeZone) : "no time yet");
  const link = site ? `${site}/jobs` : "";
  if (seesEverything(seat.role)) {
    const b = await dailyBrief(seat.userId, { now });
    if (b.nothingNeedsYou) return null;
    const lines = [
      ...section("Applicants who wrote back", b.repliesFromApplicants.count, b.repliesFromApplicants.items.slice(0, 10).map((m) => `${who(m)}${m.subject ? `: ${m.subject}` : ""}`)),
      ...section("Passed every must-have, ready for the screening form", b.readyForScreening.count, b.readyForScreening.items.slice(0, 10).map(who)),
      ...section("Recent hires with handoff steps left", b.handoffsOpen.count, b.handoffsOpen.items.map((h) => `${who(h)}: next, ${h.next.toLowerCase()} (${h.done} of ${h.of} done)`)),
      ...section("Offers answered", b.offersAnswered.count, b.offersAnswered.items.map((o) => `${who(o)}: ${o.answer === "ACCEPTED" ? "accepted" : "declined"}`)),
      ...section("Withdrew", b.withdrew.count, b.withdrew.items.slice(0, 10).map(who)),
      ...section("New applicants since yesterday", b.newApplicants.count, b.newApplicants.items.slice(0, 10).map(who)),
      ...section("Tier proposals waiting for you", b.proposalsToDecide.count, b.proposalsToDecide.items.slice(0, 10).map((a) => `${who(a)}: ${a.proposedTier}`)),
      ...section("Interviews in the next two days", b.interviewsNext48h.count, b.interviewsNext48h.items.map((i) => `${when(i.at)}: ${who(i)}, ${i.title}`)),
      ...section("Waiting for the applicant to pick a time", b.waitingForApplicantToPickATime.count, b.waitingForApplicantToPickATime.items.slice(0, 10).map(who)),
      ...section("Interviews with no scorecard", b.scorecardsMissing.count, b.scorecardsMissing.items.slice(0, 10).map((i) => `${who(i)}, ${i.title}`)),
      ...section("Screening forms not answered", b.screeningNotAnswered.count, b.screeningNotAnswered.items.slice(0, 10).map(who)),
      ...section("Drafts you haven't sent", b.unsentDrafts.count, []),
      ...section("References that came in", b.referencesAnswered.count, b.referencesAnswered.items.slice(0, 10).map((r) => `${r.referee} for ${who(r)}`)),
      ...section("Offers waiting on an answer", b.offersOut.count, b.offersOut.items.slice(0, 10).map(who)),
    ];
    const head = b.newApplicants.count ? `${b.newApplicants.count} new applicant${b.newApplicants.count === 1 ? "" : "s"}` : "What needs you today";
    return { subject: `Recruited: ${head}`, text: [...lines, link ? `Open Recruited: ${link}` : "", "", "You chose this email in Settings, Account. Turn it off there."].join("\n") };
  }
  const scope: Prisma.InterviewWhereInput = {
    userId: seat.userId,
    application: { archivedAt: null, job: { archivedAt: null }, stage: { notIn: ["REJECTED", "HIRED"] }, ...jobScope(undefined, seat.jobIds) },
    ...(seat.panelId ? { memberIds: { has: seat.panelId } } : {}),
  };
  const sel = { id: true, title: true, scheduledAt: true, application: { select: { candidate: { select: { name: true } }, job: { select: { title: true } } } } } as const;
  const [soon, owed] = await Promise.all([
    db.interview.findMany({ where: { ...scope, status: "SCHEDULED", scheduledAt: { gte: now, lte: new Date(now.getTime() + 2 * DAY) } }, orderBy: { scheduledAt: "asc" }, take: 25, select: sel }),
    db.interview.findMany({
      where: { ...scope, scorecards: { none: {} }, OR: [{ status: "DONE" }, { status: "SCHEDULED", scheduledAt: { lt: now } }] },
      orderBy: { scheduledAt: "asc" },
      take: 25,
      select: sel,
    }),
  ]);
  if (!soon.length && !owed.length) return null;
  const name = (i: (typeof soon)[number]) => ({ candidate: i.application.candidate.name, job: i.application.job.title });
  const lines = [
    ...section("Interviews in the next two days", soon.length, soon.map((i) => `${when(i.scheduledAt)}: ${who(name(i))}, ${i.title}`)),
    ...section("Waiting for a scorecard", owed.length, owed.map((i) => `${who(name(i))}, ${i.title}`)),
  ];
  return {
    subject: soon.length ? `Recruited: ${soon.length} interview${soon.length === 1 ? "" : "s"} coming up` : "Recruited: scorecards waiting",
    text: [...lines, site ? `Open Recruited: ${site}/interviews` : "", "", "You chose this email in Settings, Account. Turn it off there."].join("\n"),
  };
}

/**
 * The loop's job, every fifteen minutes: everyone who chose the email and is
 * due gets it. Claims the day before sending so two replicas can't both send.
 * Never throws.
 */
export async function sendBriefs(now = new Date()) {
  let sent = 0;
  let skipped = 0;
  try {
    const people = await db.user.findMany({ where: { briefEmail: true }, select: { id: true, email: true, name: true, briefHour: true, timeZone: true, briefSentOn: true } });
    const site = (await publicAddress()) ?? "";
    for (const p of people) {
      const { due, date } = briefDue(now, p);
      if (!due) continue;
      const won = await db.user.updateMany({ where: { id: p.id, briefSentOn: p.briefSentOn }, data: { briefSentOn: date } });
      if (!won.count) continue;
      try {
        const seat = await seatFor(p);
        const mailbox = await db.mailbox.findUnique({ where: { userId: seat.userId } });
        if (!mailbox) {
          skipped++;
          continue;
        }
        const mail = await briefText(seat, p.timeZone, now, site || mailbox.siteUrl);
        if (!mail) continue;
        await sendSmtp(
          { host: mailbox.host, port: mailbox.port, security: mailbox.security, username: mailbox.username, password: mailbox.password },
          { fromEmail: mailbox.fromEmail, fromName: mailbox.fromName, to: p.email, toName: p.name, subject: mail.subject, text: mail.text },
        );
        sent++;
      } catch (e) {
        await recordError("brief-email", e);
      }
    }
  } catch (e) {
    await recordError("brief-email", e);
  }
  return { sent, skipped };
}
