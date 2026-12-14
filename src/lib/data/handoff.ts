import { db } from "@/lib/db";
import { CLOSEOUT_STAGES } from "@/lib/data/closeout";

/**
 * The short list after a hire, worked out from what's already recorded rather
 * than ticked by hand: the offer they accepted, a start date, a first message
 * after the hire, the job closed, and everyone else told. An evergreen job
 * skips the last two, since it stays open. Each item says how to finish it.
 * Nothing here sends or changes anything. userId first.
 */

export type HandoffItem = { key: string; label: string; done: boolean; how: string };

export async function hireHandoff(userId: string, applicationId: string) {
  const a = await db.application.findFirst({
    where: { id: applicationId, userId, archivedAt: null, stage: "HIRED" },
    select: {
      id: true,
      updatedAt: true,
      job: { select: { id: true, title: true, status: true, evergreen: true } },
      offers: { orderBy: { version: "desc" }, take: 1, select: { status: true, startDate: true } },
      stageChanges: { where: { to: "HIRED" }, orderBy: { at: "desc" }, take: 1, select: { at: true } },
    },
  });
  if (!a) return null;
  const hiredAt = a.stageChanges[0]?.at ?? a.updatedAt;
  const offer = a.offers[0];
  const [sentSince, waiting] = await Promise.all([
    db.message.count({ where: { userId, applicationId: a.id, status: "SENT", sentAt: { gte: hiredAt }, kind: { not: "REJECTION" } } }),
    a.job.evergreen
      ? Promise.resolve(0)
      : db.application.count({ where: { userId, jobId: a.job.id, archivedAt: null, stage: { in: CLOSEOUT_STAGES }, messages: { none: { kind: "REJECTION" } } } }),
  ]);
  const items: HandoffItem[] = [
    {
      key: "offer",
      label: "Offer accepted",
      done: offer?.status === "ACCEPTED",
      how: offer ? "Mark the offer accepted when they say yes (they can also accept on their offer page)." : "Record the offer they accepted (record_offer).",
    },
    {
      key: "start",
      label: "Start date agreed",
      done: !!offer?.startDate,
      how: "Put the start date on the offer.",
    },
    {
      key: "welcome",
      label: "Welcome sent",
      done: sentSince > 0,
      how: "Send them a note with what happens on day one.",
    },
  ];
  if (!a.job.evergreen) {
    items.push(
      { key: "closed", label: "Job closed", done: a.job.status === "CLOSED", how: "Close the job and its listings (close_out_job with close_job), or mark it evergreen if you're still hiring." },
      {
        key: "others",
        label: "Everyone else told",
        done: waiting === 0,
        how: `${waiting} applicant${waiting === 1 ? " hasn't" : "s haven't"} heard back. Draft their notes with close_out_job.`,
      },
    );
  }
  return { hiredAt, done: items.filter((i) => i.done).length, of: items.length, items };
}
