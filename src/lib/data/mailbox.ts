import { db } from "@/lib/db";
import { sendText } from "@/lib/data/texting";
import { notFound, UserError } from "@/lib/data/errors";
import { recordError } from "@/lib/data/system";
import { SECURITY, sendSmtp, smtpReason, verifySmtp, type SmtpConfig } from "@/lib/smtp";
import {
  BULK_LIMIT,
  CONFIRMATION_BODY,
  CONFIRMATION_SUBJECT,
  DEFAULT_RECEIPT_BODY,
  DEFAULT_RECEIPT_SUBJECT,
  REMINDER_BODY,
  REMINDER_SUBJECT,
  renderPlaceholders,
  renderReceipt,
} from "@/lib/messages";
import { interviewIcs, nextMorning, readableTime } from "@/lib/ics";
import { statusPath } from "@/lib/applicant-status";
import { publicAddress } from "@/lib/data/settings";

/**
 * The person's own mailbox, and the only way mail leaves this server.
 *
 * What it will not do matters more than what it does:
 *
 * - IT SENDS FROM THE PERSON'S OWN ADDRESS, over their own SMTP, never as the
 *   instance. An applicant replies to a person they can see.
 * - IT ONLY WRITES TO AN APPLICANT ON FILE. The address is read off the
 *   Candidate row; no argument anywhere takes an address.
 * - ONE MESSAGE GOES OUT BY ITSELF: the application receipt, which states that
 *   an application arrived and promises nothing. Everything else is a draft
 *   that goes out only through sendMessage, which a tool reaches only after
 *   the person has seen the draft and said send, and the description says so.
 * - THERE IS A CEILING: DAILY_LIMIT sends a day per workspace, receipts
 *   included, so a loop in an assistant can't empty a list of applicants into
 *   someone's outbox.
 *
 * The password is stored as the person typed it (the server needs it to sign
 * in) and is never returned by any read, tool or page.
 */

export const DAILY_LIMIT = 150;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function view(m: Awaited<ReturnType<typeof db.mailbox.findUnique>>, sentLast24h: number) {
  const base = { dailyLimit: DAILY_LIMIT, sentLast24h, defaultReceipt: { subject: DEFAULT_RECEIPT_SUBJECT, body: DEFAULT_RECEIPT_BODY } };
  if (!m) return { connected: false as const, ...base };
  return {
    connected: true as const,
    host: m.host,
    port: m.port,
    security: m.security,
    username: m.username,
    fromEmail: m.fromEmail,
    fromName: m.fromName,
    verifiedAt: m.verifiedAt,
    receipt: { on: m.receiptOn, subject: m.receiptSubject, body: m.receiptBody },
    /** A reminder to each applicant the day before an interview with a time. Off until turned on. */
    remindersOn: m.reminderOn,
    /** Replies read from the inbox over IMAP: off when host is empty. */
    replies: { on: !!m.imapHost, host: m.imapHost, port: m.imapPort, checkedAt: m.imapCheckedAt, error: m.imapError },
    ...base,
  };
}

async function sentLast24h(userId: string) {
  return db.message.count({ where: { userId, sentVia: "mailbox", sentAt: { gte: new Date(Date.now() - 86400_000) } } });
}

/** The mailbox's settings without its password, plus how many sends are left today. */
export async function getMailbox(userId: string) {
  const [m, sent] = await Promise.all([db.mailbox.findUnique({ where: { userId } }), sentLast24h(userId)]);
  return view(m, sent);
}

/**
 * Connect or change the mailbox. Signs in to the server first and saves
 * nothing if that fails, so a saved mailbox is one that worked. Leave the
 * password empty to keep the saved one.
 */
export async function connectMailbox(
  userId: string,
  input: { host: string; port?: number; security?: string; username: string; password?: string; fromEmail: string; fromName?: string; siteUrl?: string },
) {
  const existing = await db.mailbox.findUnique({ where: { userId } });
  const host = input.host.trim().toLowerCase();
  if (!host || /\s|\//.test(host)) throw new UserError("host is the mail server's name, such as smtp.gmail.com.");
  const security = (input.security ?? existing?.security ?? "starttls").trim();
  if (!(SECURITY as readonly string[]).includes(security)) throw new UserError(`security is one of ${SECURITY.join(", ")}.`);
  const port = input.port ?? (security === "tls" ? 465 : 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UserError("port is a whole number, usually 587 or 465.");
  const username = input.username.trim();
  const password = input.password ? input.password : (existing?.password ?? "");
  if (!username || !password) throw new UserError("Both the username and the password are needed. For Gmail and Microsoft 365 that's your address and an app password.");
  const fromEmail = input.fromEmail.trim().toLowerCase();
  if (!EMAIL.test(fromEmail)) throw new UserError("fromEmail is the address applicants will see and reply to.");
  const fromName = (input.fromName ?? existing?.fromName ?? "").trim().slice(0, 120);

  const config: SmtpConfig = { host, port, security, username, password };
  try {
    await verifySmtp(config);
  } catch (e) {
    throw new UserError(`Nothing was saved: the mail server at ${host}:${port} said ${smtpReason(e)}.`);
  }
  const data = { host, port, security, username, password, fromEmail, fromName, verifiedAt: new Date(), ...siteUrlData(input.siteUrl) };
  const m = await db.mailbox.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  return view(m, await sentLast24h(userId));
}

/**
 * The address links in mail point at, recorded whenever the signed-in person
 * saves mailbox settings. An applicant's request never sets it: its Host
 * header is theirs to forge, and a receipt is mail from the person's account.
 */
function siteUrlData(siteUrl: string | undefined) {
  if (!siteUrl) return {};
  try {
    const u = new URL(siteUrl);
    return /^https?:$/.test(u.protocol) ? { siteUrl: u.origin } : {};
  } catch {
    return {};
  }
}

export async function disconnectMailbox(userId: string) {
  await db.mailbox.deleteMany({ where: { userId } });
  return view(null, await sentLast24h(userId));
}

/** Turn the receipt on or off, or change its words. Empty words go back to the built-in ones. */
export async function setReceipt(userId: string, input: { on?: boolean; subject?: string; body?: string; reminders?: boolean; siteUrl?: string }) {
  const m = await db.mailbox.findUnique({ where: { userId } });
  if (!m) throw new UserError("Connect a mailbox first; the receipt goes out from it.");
  const subject = input.subject?.trim().slice(0, 200);
  const body = input.body?.trim().slice(0, 4000);
  const saved = await db.mailbox.update({
    where: { userId },
    data: {
      ...(input.on !== undefined ? { receiptOn: input.on } : {}),
      ...(subject !== undefined ? { receiptSubject: subject } : {}),
      ...(body !== undefined ? { receiptBody: body } : {}),
      ...(input.reminders !== undefined ? { reminderOn: input.reminders } : {}),
      ...siteUrlData(input.siteUrl),
    },
  });
  return view(saved, await sentLast24h(userId));
}

async function deliver(userId: string, mailbox: NonNullable<Awaited<ReturnType<typeof db.mailbox.findUnique>>>, messageId: string) {
  const m = await db.message.findFirst({
    where: { id: messageId, userId },
    include: {
      application: { select: { candidate: { select: { name: true, email: true } }, job: { select: { title: true } } } },
      interview: { select: { id: true, title: true, status: true, scheduledAt: true, durationMin: true, interviewers: true, location: true } },
    },
  });
  if (!m) notFound("message");
  const to = m.application.candidate;
  const iv = m.interview;
  let ics: { method: "REQUEST"; content: string } | undefined;
  if (iv?.scheduledAt && iv.status === "SCHEDULED") {
    // Each invite for the same interview updates the one before it in their calendar.
    const sequence = await db.message.count({ where: { userId, interviewId: iv.id, status: "SENT", sentVia: "mailbox" } });
    ics = {
      method: "REQUEST",
      content: interviewIcs({
        uid: `${iv.id}@recruited.tools`,
        start: iv.scheduledAt,
        durationMin: iv.durationMin ?? 0,
        title: `${iv.title}: ${m.application.job.title}`,
        description: iv.interviewers ? `With ${iv.interviewers}` : "",
        location: iv.location,
        organizer: { name: mailbox.fromName, email: mailbox.fromEmail },
        attendee: { name: to.name, email: to.email },
        method: "REQUEST",
        sequence,
      }),
    };
  }
  try {
    await sendSmtp(mailbox, {
      fromEmail: mailbox.fromEmail,
      fromName: mailbox.fromName,
      to: to.email,
      toName: to.name,
      subject: m.subject || "(no subject)",
      text: m.body,
      ics,
    });
  } catch (e) {
    const reason = smtpReason(e);
    await db.message.update({ where: { id: m.id }, data: { sendError: reason } });
    throw new UserError(`Not sent: your mail server said ${reason}. The draft is still there.`);
  }
  return db.message.update({ where: { id: m.id }, data: { status: "SENT", sentVia: "mailbox", sentAt: new Date(), sendError: "" } });
}

/**
 * Send one draft from the person's mailbox. Call only after they have seen
 * this draft and said send: this is the step that can't be taken back.
 */
export async function sendMessage(userId: string, messageId: string) {
  const m = await db.message.findFirst({ where: { id: messageId, userId, application: { archivedAt: null, job: { archivedAt: null } } } });
  if (!m) notFound("message");
  if (m.status === "SENT") throw new UserError("That message was already sent.");
  if (m.status === "RECEIVED") throw new UserError("That's a reply from the applicant, not something to send.");
  if (!m.body.trim()) throw new UserError("The message is empty.");
  // WhatsApp and SMS go through the workspace's Twilio account instead (texting.ts).
  if (m.channel !== "email") return sendText(userId, m.id);
  const mailbox = await db.mailbox.findUnique({ where: { userId } });
  if (!mailbox) throw new UserError("No mailbox is connected, so nothing can be sent from here. Connect one in Settings, or send from your own email and mark the message sent.");
  if ((await sentLast24h(userId)) >= DAILY_LIMIT) throw new UserError(`That's ${DAILY_LIMIT} sent in the last 24 hours, the most this workspace sends in a day. The draft is kept; send it later.`);
  return deliver(userId, mailbox, m.id);
}

/**
 * Send a draft later, from the mailbox, at a time the person chose: "morning"
 * is 9:00 where the applicant is (from their browser when they applied or
 * booked; UTC when unknown). Like sendMessage, only after they saw the draft
 * and said send. null takes it off the schedule. The loop sends it within
 * fifteen minutes of the time; editing the draft keeps the time.
 */
export async function scheduleSend(userId: string, messageId: string, when: Date | "morning" | null, now = new Date()) {
  const m = await db.message.findFirst({
    where: { id: messageId, userId, application: { archivedAt: null, job: { archivedAt: null } } },
    select: { id: true, status: true, body: true, channel: true, application: { select: { candidate: { select: { timeZone: true } } } } },
  });
  if (!m) notFound("message");
  if (m.status !== "DRAFT") throw new UserError("Only a draft can be scheduled.");
  if (when === null) return db.message.update({ where: { id: m.id }, data: { sendAt: null } });
  if (!m.body.trim()) throw new UserError("The message is empty.");
  if (m.channel !== "email" && !(await db.texting.findUnique({ where: { userId }, select: { id: true } })))
    throw new UserError("No Twilio account is connected, so this can't be sent later from here. The owner adds one in Settings.");
  if (m.channel === "email" && !(await db.mailbox.findUnique({ where: { userId }, select: { id: true } })))
    throw new UserError("No mailbox is connected, so nothing can be sent later from here. Connect one in Settings first.");
  const at = when === "morning" ? nextMorning(m.application.candidate.timeZone, now) : when;
  if (Number.isNaN(at.getTime())) throw new UserError("send_at isn't a time. Use ISO 8601 with an offset, e.g. 2026-12-15T09:00:00-05:00.");
  if (at.getTime() < now.getTime() + 60_000) throw new UserError("That time has passed. To send now, leave send_at out.");
  if (at.getTime() > now.getTime() + 30 * 86_400_000) throw new UserError("Schedule at most 30 days ahead.");
  return db.message.update({ where: { id: m.id }, data: { sendAt: at, sendError: "" } });
}

/** The loop's job: drafts whose time came. Each is claimed before it goes, so two replicas can't both send. Never throws. */
export async function sendScheduled(now = new Date()) {
  let sent = 0;
  try {
    const due = await db.message.findMany({ where: { status: "DRAFT", sendAt: { lte: now } }, select: { id: true, userId: true, sendAt: true }, take: 200, orderBy: { sendAt: "asc" } });
    for (const d of due) {
      const won = await db.message.updateMany({ where: { id: d.id, status: "DRAFT", sendAt: d.sendAt }, data: { sendAt: null } });
      if (!won.count) continue;
      try {
        await sendMessage(d.userId, d.id);
        sent++;
      } catch (e) {
        // The draft stays, with the reason, for the person to see.
        const reason = e instanceof Error ? e.message : String(e);
        await db.message.updateMany({ where: { id: d.id, status: "DRAFT" }, data: { sendError: `Scheduled send didn't go: ${reason}`.slice(0, 500) } });
      }
    }
  } catch (e) {
    await recordError("send-later", e);
  }
  return { sent };
}

/**
 * Send several drafts the person approved as a batch. Checks the daily limit
 * for the whole batch first, then sends one at a time; one that fails (already
 * sent, or the server refused it) is reported and the rest still go.
 */
export async function sendMany(userId: string, messageIds: string[]) {
  const ids = Array.from(new Set(messageIds.filter(Boolean)));
  if (!ids.length) throw new UserError("Name at least one draft.");
  if (ids.length > BULK_LIMIT) throw new UserError(`Send at most ${BULK_LIMIT} at a time.`);
  const found = await db.message.findMany({ where: { id: { in: ids }, userId, application: { archivedAt: null, job: { archivedAt: null } } }, select: { id: true, channel: true } });
  if (found.length !== ids.length) notFound("message");
  const texts = new Set(found.filter((m) => m.channel !== "email").map((m) => m.id));
  const mailbox = await db.mailbox.findUnique({ where: { userId } });
  if (!mailbox && texts.size < ids.length) throw new UserError("No mailbox is connected, so nothing can be sent from here. Connect one in Settings, or send from your own email and mark the messages sent.");
  const left = DAILY_LIMIT - (await sentLast24h(userId));
  if (ids.length > left) throw new UserError(`That's ${ids.length} to send and ${Math.max(left, 0)} left of today's ${DAILY_LIMIT}. Nothing was sent; send fewer, or the rest tomorrow.`);
  const results: { id: string; sent: boolean; error?: string }[] = [];
  for (const id of ids) {
    try {
      const m = await db.message.findFirst({ where: { id, userId }, select: { status: true, body: true } });
      if (m?.status === "SENT") throw new UserError("Already sent.");
      if (m?.status === "RECEIVED") throw new UserError("That's a reply from the applicant, not something to send.");
      if (!m?.body.trim()) throw new UserError("The message is empty.");
      if (texts.has(id)) await sendText(userId, id);
      else await deliver(userId, mailbox!, id);
      results.push({ id, sent: true });
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
      results.push({ id, sent: false, error: e.message });
    }
  }
  return { sent: results.filter((r) => r.sent).length, failed: results.filter((r) => !r.sent).length, results };
}

/**
 * The application receipt, after someone applies through an apply link. Never
 * throws: a mail problem must not reach the applicant, who already applied. A
 * receipt that couldn't go stays as a draft with the reason, where the daily
 * brief and the applicant's page show it.
 */
export async function sendReceipt(userId: string, applicationId: string) {
  try {
    const mailbox = await db.mailbox.findUnique({ where: { userId } });
    if (!mailbox?.receiptOn) return null;
    const a = await db.application.findFirst({
      where: { id: applicationId, userId, archivedAt: null, job: { archivedAt: null } },
      include: { candidate: { select: { name: true } }, job: { select: { title: true } }, user: { select: { name: true, companyName: true } } },
    });
    if (!a) return null;
    if (await db.message.findFirst({ where: { userId, applicationId: a.id, kind: "RECEIPT" }, select: { id: true } })) return null;
    const company = a.user.companyName || "our company";
    const site = (await publicAddress()) ?? mailbox.siteUrl;
    const vars = {
      first_name: a.candidate.name.trim().split(/\s+/)[0] || "there",
      job: a.job.title,
      company,
      sender: mailbox.fromName || a.user.name || company,
      status_link: site ? `${site}${statusPath(a.screenToken)}` : "",
    };
    const message = await db.message.create({
      data: {
        userId,
        applicationId: a.id,
        kind: "RECEIPT",
        subject: renderReceipt(mailbox.receiptSubject || DEFAULT_RECEIPT_SUBJECT, vars),
        body: renderReceipt(mailbox.receiptBody || DEFAULT_RECEIPT_BODY, vars),
        writtenBy: "app",
      },
    });
    return await tryReceipt(userId, mailbox, message.id);
  } catch (e) {
    await recordError("receipt", e);
    return null;
  }
}

/** One try at a receipt: held if today's limit is spent, otherwise sent, counting the try either way. */
async function tryReceipt(userId: string, mailbox: NonNullable<Awaited<ReturnType<typeof db.mailbox.findUnique>>>, messageId: string) {
  await db.message.update({ where: { id: messageId }, data: { attempts: { increment: 1 } } });
  if ((await sentLast24h(userId)) >= DAILY_LIMIT) {
    return db.message.update({ where: { id: messageId }, data: { sendError: `Held: ${DAILY_LIMIT} already sent in the last 24 hours.` } });
  }
  try {
    return await deliver(userId, mailbox, messageId);
  } catch {
    return db.message.findUnique({ where: { id: messageId } });
  }
}

export const RECEIPT_TRIES = 3;

/**
 * Try again the receipts that didn't go: the mail server was down, or the day's
 * limit was spent. Only receipts, only unsent ones the app wrote, made in the
 * last two days, at most three tries each, and only while the receipt is still
 * switched on. A draft a person wrote is never sent by this. Instance-level:
 * it walks each workspace's own receipts by its own userId. Never throws.
 */
export async function retryReceipts(now = new Date()) {
  let sent = 0;
  let tried = 0;
  try {
    const due = await db.message.findMany({
      where: {
        kind: "RECEIPT",
        status: "DRAFT",
        writtenBy: "app",
        sendError: { not: "" },
        attempts: { lt: RECEIPT_TRIES },
        createdAt: { gte: new Date(now.getTime() - 2 * 86400_000) },
        application: { archivedAt: null, job: { archivedAt: null } },
      },
      select: { id: true, userId: true },
      orderBy: { createdAt: "asc" },
      take: 200,
    });
    for (const m of due) {
      const mailbox = await db.mailbox.findUnique({ where: { userId: m.userId } });
      if (!mailbox?.receiptOn) continue;
      tried++;
      const r = await tryReceipt(m.userId, mailbox, m.id);
      if (r?.status === "SENT") sent++;
    }
  } catch (e) {
    await recordError("receipt-retry", e);
  }
  return { tried, sent };
}

type Box = NonNullable<Awaited<ReturnType<typeof db.mailbox.findUnique>>>;

/** What a confirmation or a reminder says about one interview, filled in for the applicant. */
async function interviewNote(userId: string, mailbox: Box, interviewId: string, subject: string, body: string) {
  const i = await db.interview.findFirst({
    where: { id: interviewId, userId, status: "SCHEDULED", scheduledAt: { not: null }, application: { archivedAt: null, job: { archivedAt: null } } },
    include: { application: { include: { candidate: true, job: { select: { title: true } }, user: { select: { name: true, companyName: true } } } } },
  });
  if (!i?.scheduledAt) return null;
  const a = i.application;
  const company = a.user.companyName || "our company";
  const vars = {
    first_name: a.candidate.name.trim().split(/\s+/)[0] || "there",
    job: a.job.title,
    company,
    sender: mailbox.fromName || a.user.name || company,
    title: i.title.charAt(0).toLowerCase() + i.title.slice(1),
    when: readableTime(i.scheduledAt, a.candidate.timeZone, i.durationMin),
    where: i.location || (i.format === "phone" ? "a phone call" : ""),
    with: i.interviewers,
  };
  return { interview: i, applicationId: a.id, subject: renderPlaceholders(subject, vars), body: renderPlaceholders(body, vars) };
}

/**
 * The booking confirmation, after an applicant picks a time. Sent like the
 * receipt: only while receipts are on, never twice for the same time, and it
 * never throws, since the applicant has already booked.
 */
export async function sendBookingConfirmation(userId: string, interviewId: string) {
  try {
    const mailbox = await db.mailbox.findUnique({ where: { userId } });
    if (!mailbox?.receiptOn) return null;
    const note = await interviewNote(userId, mailbox, interviewId, CONFIRMATION_SUBJECT, CONFIRMATION_BODY);
    if (!note) return null;
    if (await db.message.findFirst({ where: { userId, interviewId, kind: "CONFIRMATION", status: "SENT", createdAt: { gte: note.interview.updatedAt } }, select: { id: true } })) return null;
    const message = await db.message.create({
      data: { userId, applicationId: note.applicationId, interviewId, kind: "CONFIRMATION", subject: note.subject, body: note.body, writtenBy: "app" },
    });
    return await tryReceipt(userId, mailbox, message.id);
  } catch (e) {
    await recordError("booking-confirmation", e);
    return null;
  }
}

/** How far ahead a reminder goes, and the least notice worth reminding about. */
export const REMINDER_AHEAD_MS = 24 * 60 * 60 * 1000;
export const REMINDER_MIN_MS = 2 * 60 * 60 * 1000;

/**
 * The day-before reminders, run by the background loop. Only workspaces whose
 * owner turned reminders on; only interviews with a time between two and
 * twenty-four hours away; once per time (a new time is reminded again). A
 * reminder that can't go is a draft with the reason, like a receipt, and isn't
 * retried: by the next day it would be late. Never throws.
 */
export async function sendReminders(now = new Date()) {
  let sent = 0;
  try {
    const boxes = await db.mailbox.findMany({ where: { reminderOn: true } });
    for (const mailbox of boxes) {
      const due = await db.interview.findMany({
        where: {
          userId: mailbox.userId,
          status: "SCHEDULED",
          scheduledAt: { gt: new Date(now.getTime() + REMINDER_MIN_MS), lte: new Date(now.getTime() + REMINDER_AHEAD_MS) },
          application: { archivedAt: null, job: { archivedAt: null }, stage: { notIn: ["REJECTED", "HIRED"] } },
        },
        select: { id: true, scheduledAt: true, remindedFor: true },
        take: 100,
      });
      for (const i of due) {
        if (i.remindedFor && i.scheduledAt && i.remindedFor.getTime() === i.scheduledAt.getTime()) continue;
        // Claim it first, so two replicas can't both remind.
        const won = await db.interview.updateMany({ where: { id: i.id, OR: [{ remindedFor: null }, { remindedFor: { not: i.scheduledAt! } }] }, data: { remindedFor: i.scheduledAt } });
        if (!won.count) continue;
        const note = await interviewNote(mailbox.userId, mailbox, i.id, REMINDER_SUBJECT, REMINDER_BODY);
        if (!note) continue;
        const message = await db.message.create({
          data: { userId: mailbox.userId, applicationId: note.applicationId, interviewId: i.id, kind: "REMINDER", subject: note.subject, body: note.body, writtenBy: "app", attempts: 1 },
        });
        if ((await sentLast24h(mailbox.userId)) >= DAILY_LIMIT) {
          await db.message.update({ where: { id: message.id }, data: { sendError: `Held: ${DAILY_LIMIT} already sent in the last 24 hours.` } });
          continue;
        }
        try {
          await deliver(mailbox.userId, mailbox, message.id);
          sent++;
        } catch {
          // deliver kept the reason on the draft.
        }
      }
    }
  } catch (e) {
    await recordError("reminders", e);
  }
  return { sent };
}
