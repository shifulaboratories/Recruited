import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { UserError } from "@/lib/data/errors";
import { replyBody } from "@/lib/reply-text";
import { recordError } from "@/lib/data/system";

/**
 * Replies: what applicants write back, read from the workspace mailbox's own
 * inbox over IMAP and filed under the application, so the message log has
 * both sides. It uses the mailbox's username and password; the owner gives
 * the IMAP host (imap.gmail.com, outlook.office365.com) and turns it on.
 *
 * What it reads: only mail FROM an address that is an applicant in this
 * workspace. Everything else in the inbox is looked at by its envelope (the
 * sender) and never downloaded or stored. The inbox is opened read-only, so
 * nothing is marked read, moved or deleted. Attachments stay in the inbox;
 * only the text, with the quoted history cut, is kept.
 *
 * The background loop checks every fifteen minutes from the last message it
 * saw (IMAP UID). The first check, or one after the server renumbers the
 * inbox, looks back 14 days. The Message-ID header makes a second read of the
 * same email a no-op.
 */

export const LOOKBACK_DAYS = 14;
const PER_CHECK = 200;
const TIMEOUT_MS = 15_000;

export type IncomingMail = { messageId: string; from: string; subject: string; date: Date; text: string };

type ImapBox = { host: string; port: number; username: string; password: string };

async function open(box: ImapBox) {
  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({
    host: box.host,
    port: box.port,
    secure: box.port === 993,
    auth: { user: box.username, pass: box.password },
    logger: false,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS * 3,
  });
  try {
    await client.connect();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new UserError(
      /auth|login|credential|password/i.test(message)
        ? `${box.host} refused the sign-in. It uses the same username and app password as sending; check IMAP is turned on for the account.`
        : `Couldn't reach ${box.host}:${box.port}. ${message}`,
    );
  }
  return client;
}

/** Turn replies on (after signing in to the inbox once), or off. Owner's, through set_mailbox. */
export async function setReplies(userId: string, input: { host?: string; port?: number; on?: boolean }) {
  const m = await db.mailbox.findUnique({ where: { userId } });
  if (!m) throw new UserError("Connect the mailbox first; replies are read with the same sign-in.");
  if (input.on === false && !input.host) {
    await db.mailbox.update({ where: { userId }, data: { imapHost: "", imapError: "", imapLastUid: 0, imapValidity: "" } });
    return;
  }
  const host = (input.host ?? m.imapHost).trim().toLowerCase();
  if (!host) throw new UserError("Give the IMAP server, e.g. imap.gmail.com or outlook.office365.com.");
  if (!/^[a-z0-9.-]+$/.test(host)) throw new UserError("That isn't a server name.");
  const port = input.port ?? m.imapPort ?? 993;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UserError("port is a number, usually 993.");
  const client = await open({ host, port, username: m.username, password: m.password });
  try {
    await client.mailboxOpen("INBOX", { readOnly: true });
  } finally {
    await client.logout().catch(() => undefined);
  }
  const changed = host !== m.imapHost;
  await db.mailbox.update({
    where: { userId },
    data: { imapHost: host, imapPort: port, imapError: "", ...(changed ? { imapLastUid: 0, imapValidity: "" } : {}) },
  });
}

/**
 * File mail that came from applicants. Each email goes under the applicant's
 * live application they were last written to (or their newest). Mail from
 * anyone else is ignored. Returns how many were filed.
 */
export async function fileReplies(userId: string, mails: IncomingMail[]) {
  let filed = 0;
  for (const mail of mails) {
    const from = mail.from.trim().toLowerCase();
    if (!from) continue;
    const candidate = await db.candidate.findFirst({
      where: { userId, OR: [{ email: { equals: from, mode: "insensitive" } }, { otherEmails: { has: from } }] },
      select: { id: true },
    });
    if (!candidate) continue;
    const apps = await db.application.findMany({
      where: { userId, candidateId: candidate.id, archivedAt: null, job: { archivedAt: null } },
      select: { id: true, createdAt: true, messages: { where: { status: "SENT" }, orderBy: { sentAt: "desc" }, take: 1, select: { sentAt: true } } },
    });
    if (!apps.length) continue;
    const last = (a: (typeof apps)[number]) => (a.messages[0]?.sentAt ?? a.createdAt).getTime();
    const app = apps.sort((x, y) => last(y) - last(x))[0];
    const externalId = (mail.messageId || `sha:${createHash("sha256").update(`${from}|${mail.date.toISOString()}|${mail.subject}`).digest("hex")}`).slice(0, 300);
    try {
      await db.message.create({
        data: {
          userId,
          applicationId: app.id,
          kind: "REPLY",
          status: "RECEIVED",
          subject: mail.subject.slice(0, 500),
          body: replyBody(mail.text) || "(no text; open it in your inbox)",
          writtenBy: "applicant",
          sentVia: "imap",
          externalId,
          sentAt: mail.date,
        },
      });
      filed++;
    } catch (e) {
      if ((e as { code?: string })?.code !== "P2002") throw e; // P2002: already filed
    }
  }
  return filed;
}

/** One mailbox's inbox, from where the last check stopped. Records the outcome on the mailbox. */
export async function checkInbox(userId: string, now = new Date()) {
  const m = await db.mailbox.findUnique({ where: { userId } });
  if (!m?.imapHost) return { filed: 0 };
  let client: Awaited<ReturnType<typeof open>> | null = null;
  try {
    client = await open({ host: m.imapHost, port: m.imapPort, username: m.username, password: m.password });
    const box = await client.mailboxOpen("INBOX", { readOnly: true });
    const validity = String(box.uidValidity ?? "");
    const fresh = validity !== m.imapValidity || m.imapLastUid === 0;
    const query = fresh ? { since: new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000) } : { uid: `${m.imapLastUid + 1}:*` };
    const uids = (((await client.search(query, { uid: true })) || []) as number[]).filter((u) => fresh || u > m.imapLastUid).sort((a, b) => a - b).slice(0, PER_CHECK);
    let lastUid = fresh ? 0 : m.imapLastUid;
    const wanted: number[] = [];
    if (uids.length) {
      const envelopes = await client.fetchAll(uids, { uid: true, envelope: true }, { uid: true });
      const senders = new Map<number, string>();
      for (const e of envelopes) {
        const addr = e.envelope?.from?.[0]?.address?.toLowerCase();
        if (addr && addr !== m.fromEmail.toLowerCase()) senders.set(e.uid, addr);
        lastUid = Math.max(lastUid, e.uid);
      }
      const addrs = [...new Set(senders.values())];
      const known = new Set(
        (
          await db.candidate.findMany({
            where: { userId, OR: [{ email: { in: addrs, mode: "insensitive" } }, { otherEmails: { hasSome: addrs } }] },
            select: { email: true, otherEmails: true },
          })
        ).flatMap((c) => [c.email.toLowerCase(), ...c.otherEmails]),
      );
      for (const [uid, addr] of senders) if (known.has(addr)) wanted.push(uid);
    }
    const mails: IncomingMail[] = [];
    if (wanted.length) {
      const { simpleParser } = await import("mailparser");
      for (const msg of await client.fetchAll(wanted, { uid: true, source: true }, { uid: true })) {
        if (!msg.source) continue;
        const parsed = await simpleParser(msg.source.subarray(0, 2_000_000));
        const from = parsed.from?.value?.[0]?.address ?? "";
        const text = parsed.text || (typeof parsed.html === "string" ? parsed.html.replace(/<[^>]+>/g, " ") : "");
        mails.push({ messageId: parsed.messageId ?? "", from, subject: parsed.subject ?? "", date: parsed.date ?? now, text });
      }
    }
    const filed = await fileReplies(userId, mails);
    await db.mailbox.update({ where: { userId }, data: { imapValidity: validity, imapLastUid: lastUid, imapCheckedAt: now, imapError: "" } });
    return { filed };
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    await db.mailbox.update({ where: { userId }, data: { imapCheckedAt: now, imapError: message } });
    return { filed: 0, error: message };
  } finally {
    await client?.logout().catch(() => undefined);
  }
}

/** The loop's job: every mailbox with replies on. Never throws. */
export async function checkReplies(now = new Date()) {
  let filed = 0;
  try {
    const boxes = await db.mailbox.findMany({ where: { NOT: { imapHost: "" } }, select: { userId: true } });
    for (const b of boxes) filed += (await checkInbox(b.userId, now).catch(() => ({ filed: 0 }))).filed;
    return { mailboxes: boxes.length, filed };
  } catch (e) {
    await recordError("replies", e);
    return { filed };
  }
}
