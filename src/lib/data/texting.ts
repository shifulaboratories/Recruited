import { db } from "@/lib/db";
import { notFound, UserError } from "@/lib/data/errors";
import { recordError } from "@/lib/data/system";

/**
 * WhatsApp and SMS to applicants, through the workspace's own Twilio account.
 * Off until the owner adds the account in Settings or with set_text_messaging;
 * Recruited signs up for nothing. It sends exactly like the mailbox does: a
 * draft the person saw and said send, to the phone on the applicant's record,
 * and nothing else. Receipts stay email-only.
 *
 * WhatsApp only allows a free-form message within 24 hours of the applicant
 * last writing to the number; outside that window Twilio refuses it (code
 * 63016) and the reason comes back. Templates are not built.
 *
 * userId first. The auth token is written here and never read back out.
 */

export const TEXT_CHANNELS = ["whatsapp", "sms"] as const;
export type TextChannel = (typeof TEXT_CHANNELS)[number];
export const TEXT_DAILY_LIMIT = 150;
const API = "https://api.twilio.com/2010-04-01";
const E164 = /^\+[1-9]\d{6,14}$/;

/** A phone as people write it ("+63 917 123 4567", "(415) 555-0100") as E.164, or null. Numbers without a + are not guessed at. */
export function toE164(phone: string): string | null {
  const p = phone.trim().replace(/[\s().-]/g, "");
  return E164.test(p) ? p : null;
}

function auth(sid: string, token: string) {
  return `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`;
}

/** What's connected, without the token. */
export async function textingStatus(userId: string) {
  const t = await db.texting.findUnique({ where: { userId } });
  if (!t) return { connected: false as const, whatsapp: false, sms: false };
  const since = new Date(Date.now() - 86_400_000);
  const sentToday = await db.message.count({ where: { userId, sentVia: "twilio", sentAt: { gte: since } } });
  return {
    connected: true as const,
    accountSid: t.accountSid,
    whatsapp: !!t.whatsappFrom,
    whatsappFrom: t.whatsappFrom,
    sms: !!t.smsFrom,
    smsFrom: t.smsFrom,
    verifiedAt: t.verifiedAt,
    sentToday,
    dailyLimit: TEXT_DAILY_LIMIT,
  };
}

/**
 * Connect or change the Twilio account. Checks the account SID and token with
 * Twilio before saving. An empty accountSid disconnects. Owner only (the
 * caller checks the seat). The token may be left out to keep the saved one.
 */
export async function setTexting(userId: string, input: { accountSid: string; authToken?: string; whatsappFrom?: string; smsFrom?: string }) {
  const sid = input.accountSid.trim();
  if (!sid) {
    await db.texting.deleteMany({ where: { userId } });
    return textingStatus(userId);
  }
  if (!/^AC[0-9a-f]{32}$/i.test(sid)) throw new UserError("That isn't a Twilio account SID. It starts with AC and is 34 characters, on the Twilio console's front page.");
  const had = await db.texting.findUnique({ where: { userId } });
  const token = input.authToken?.trim() || (had?.accountSid === sid ? had.authToken : "");
  if (!token) throw new UserError("Add the auth token too, from the same page of the Twilio console.");
  const wa = input.whatsappFrom === undefined ? (had?.whatsappFrom ?? "") : input.whatsappFrom.trim() ? toE164(input.whatsappFrom) : "";
  const sms = input.smsFrom === undefined ? (had?.smsFrom ?? "") : input.smsFrom.trim() ? toE164(input.smsFrom) : "";
  if (wa === null || sms === null) throw new UserError("Write the sender numbers in international form with a plus, e.g. +14155550100.");
  if (!wa && !sms) throw new UserError("Give at least one sender: the WhatsApp number, the SMS number, or both.");
  let res: Response;
  try {
    res = await fetch(`${API}/Accounts/${sid}.json`, { headers: { authorization: auth(sid, token) }, signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new UserError("Couldn't reach Twilio to check the account. Try again in a moment.");
  }
  if (res.status === 401 || res.status === 404) throw new UserError("Twilio didn't accept that account SID and auth token. Copy both again from the console.");
  if (!res.ok) throw new UserError(`Twilio answered ${res.status} when checking the account. Try again in a moment.`);
  const data = { accountSid: sid, authToken: token, whatsappFrom: wa, smsFrom: sms, verifiedAt: new Date() };
  await db.texting.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  return textingStatus(userId);
}

/**
 * Send one text draft: WhatsApp or SMS, to the applicant's phone. Like the
 * mailbox, only after the person saw it and said send. Refuses with a plain
 * reason when there's no account, no sender for the channel, no phone in
 * international form, or the day's limit is reached.
 */
export async function sendText(userId: string, messageId: string) {
  const m = await db.message.findFirst({
    where: { id: messageId, userId, application: { archivedAt: null, job: { archivedAt: null } } },
    include: { application: { select: { candidate: { select: { phone: true, name: true } } } } },
  });
  if (!m) notFound("message");
  if (m.status === "SENT") throw new UserError("That message was already sent.");
  if (m.status === "RECEIVED") throw new UserError("That's a reply from the applicant, not something to send.");
  if (!m.body.trim()) throw new UserError("The message is empty.");
  const channel = m.channel as TextChannel;
  if (!(TEXT_CHANNELS as readonly string[]).includes(channel)) throw new UserError("That message is an email; send it from the mailbox.");
  const t = await db.texting.findUnique({ where: { userId } });
  if (!t) throw new UserError("No Twilio account is connected, so WhatsApp and SMS can't be sent from here. The owner adds one in Settings. The draft is kept.");
  const from = channel === "whatsapp" ? t.whatsappFrom : t.smsFrom;
  if (!from) throw new UserError(`The connected Twilio account has no ${channel === "whatsapp" ? "WhatsApp" : "SMS"} sender. Add one in Settings, or send it another way.`);
  const to = toE164(m.application.candidate.phone);
  if (!to) throw new UserError(`${m.application.candidate.name}'s phone isn't in international form (+ and country code), so it can't be texted. Ask them for it, or email instead.`);
  const since = new Date(Date.now() - 86_400_000);
  if ((await db.message.count({ where: { userId, sentVia: "twilio", sentAt: { gte: since } } })) >= TEXT_DAILY_LIMIT)
    throw new UserError(`That's ${TEXT_DAILY_LIMIT} texts in the last 24 hours, the most this workspace sends in a day. The draft is kept.`);
  const prefix = channel === "whatsapp" ? "whatsapp:" : "";
  const form = new URLSearchParams({ To: `${prefix}${to}`, From: `${prefix}${from}`, Body: m.body.slice(0, 1600) });
  let res: Response;
  try {
    res = await fetch(`${API}/Accounts/${t.accountSid}/Messages.json`, {
      method: "POST",
      headers: { authorization: auth(t.accountSid, t.authToken), "content-type": "application/x-www-form-urlencoded" },
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    await recordError("texting", e);
    await db.message.update({ where: { id: m.id }, data: { sendError: "Couldn't reach Twilio." } });
    throw new UserError("Not sent: couldn't reach Twilio. The draft is still there.");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string; code?: number };
    const reason =
      body.code === 63016
        ? "WhatsApp only allows a free-form message within 24 hours of the applicant last writing to your number. Email them, or ask them to message you first."
        : `Twilio said: ${body.message ?? `status ${res.status}`}`;
    await db.message.update({ where: { id: m.id }, data: { sendError: reason.slice(0, 500) } });
    throw new UserError(`Not sent. ${reason} The draft is still there.`);
  }
  return db.message.update({ where: { id: m.id }, data: { status: "SENT", sentVia: "twilio", sentAt: new Date(), sendError: "" } });
}
