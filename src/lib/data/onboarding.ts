import { db } from "@/lib/db";

/**
 * The getting-started checklist on Jobs: five things a new workspace does
 * once, each ticked from what's already in the database rather than from a
 * record of clicks, so doing a step through Claude ticks it too.
 *
 * userId is the workspace, personId the person looking: "connect Claude" is
 * theirs, the rest belongs to the workspace.
 */

export type Step = { key: "company" | "claude" | "role" | "mailbox" | "team"; done: boolean };

export async function gettingStarted(userId: string, personId: string) {
  const [workspace, person, connected, live, mailbox, teammates, invites] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { companyName: true } }),
    db.user.findUnique({ where: { id: personId }, select: { checklistDismissedAt: true } }),
    db.connection.count({ where: { userId: personId, lastUsedAt: { not: null } } }),
    // A real role: a LIVE listing on a job that isn't the sample.
    db.listing.count({ where: { userId, status: "LIVE", job: { archivedAt: null, sample: false } } }),
    db.mailbox.count({ where: { userId } }),
    db.membership.count({ where: { workspaceId: userId } }),
    db.invite.count({ where: { workspaceId: userId } }),
  ]);
  const steps: Step[] = [
    { key: "company", done: !!workspace?.companyName.trim() },
    { key: "claude", done: connected > 0 },
    { key: "role", done: live > 0 },
    { key: "mailbox", done: mailbox > 0 },
    { key: "team", done: teammates + invites > 0 },
  ];
  const remaining = steps.filter((s) => !s.done).length;
  return { steps, remaining, dismissed: !!person?.checklistDismissedAt, connected: connected > 0 };
}

/** Hide the checklist for this person, or bring it back. Their own preference, so it takes their own id. */
export async function setChecklistDismissed(personId: string, dismissed: boolean) {
  await db.user.update({ where: { id: personId }, data: { checklistDismissedAt: dismissed ? new Date() : null } });
}

/**
 * A teammate's first look: whether they hid the welcome card, and whether their
 * own Claude is connected. The card shares checklistDismissedAt with the owner's
 * checklist; a person only ever sees one of the two.
 */
export async function teammateWelcome(personId: string) {
  const [person, connected] = await Promise.all([
    db.user.findUnique({ where: { id: personId }, select: { checklistDismissedAt: true } }),
    db.connection.count({ where: { userId: personId, lastUsedAt: { not: null } } }),
  ]);
  return { dismissed: !!person?.checklistDismissedAt, connected: connected > 0 };
}
