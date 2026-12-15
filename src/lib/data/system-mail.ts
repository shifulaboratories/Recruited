import { db } from "@/lib/db";

/**
 * Mail the instance sends on its own behalf, to people with an account: a
 * sign-in link, a password reset. Not to applicants; those go through the
 * workspace's own mailbox in mailbox.ts, with its rules.
 *
 * The one sender for now is the instance owner's connected mailbox, as the
 * error alert in system.ts uses. With none connected nothing is sent and the
 * message goes to the server log, where whoever runs the instance can read
 * it, which is how password resets already worked. Instance-level: it reads
 * the owner's mailbox to send, never to show.
 */
export async function systemMail(m: { to: string; subject: string; text: string }): Promise<{ sent: boolean }> {
  const owner = await db.user.findFirst({ where: { role: "OWNER" }, orderBy: { createdAt: "asc" }, select: { id: true } });
  const mailbox = owner ? await db.mailbox.findUnique({ where: { userId: owner.id } }) : null;
  if (!mailbox) {
    console.log(`\n  Mail to ${m.to} (no mailbox is connected, so it's here instead):\n  ${m.subject}\n${m.text.replace(/^/gm, "    ")}\n`);
    return { sent: false };
  }
  const { sendSmtp } = await import("@/lib/smtp");
  await sendSmtp(
    { host: mailbox.host, port: mailbox.port, security: mailbox.security, username: mailbox.username, password: mailbox.password },
    { fromEmail: mailbox.fromEmail, fromName: mailbox.fromName || "Recruited", to: m.to, toName: "", subject: m.subject, text: m.text },
  );
  return { sent: true };
}

/** Whether systemMail reaches an inbox rather than the log, so the sign-in page can offer emailed links. */
export async function systemMailOn() {
  const owner = await db.user.findFirst({ where: { role: "OWNER" }, orderBy: { createdAt: "asc" }, select: { id: true } });
  return !!owner && (await db.mailbox.count({ where: { userId: owner.id } })) > 0;
}
