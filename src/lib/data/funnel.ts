import { db } from "@/lib/db";
import { readQuestions } from "@/lib/forms";

/**
 * Form drop-off: anonymous counts of how far people get through a public
 * form, so a person can see which question loses applicants. The page sends
 * "open", "start" and the first time each question is reached; the server
 * counts "sent" itself when a form is saved. Nothing identifies anyone: no
 * address, no id, no answer, only a number per form, day and event. The form
 * tells applicants it counts this.
 *
 * recordFunnel is public (the form's own slug names the workspace, like the
 * apply route). The read takes userId first.
 */

const DAY = 86_400_000;
const today = (now = new Date()) => new Date(Math.floor(now.getTime() / DAY) * DAY);

async function bump(userId: string, formId: string, event: string, now = new Date()) {
  const day = today(now);
  await db.formFunnel.upsert({
    where: { formId_day_event: { formId, day, event } },
    create: { userId, formId, day, event, count: 1 },
    update: { count: { increment: 1 } },
  });
}

/**
 * Count what one page view reported. target is the listing slug for an apply
 * page, or the form slug for a screening form. Unknown targets and events are
 * dropped without a word. Never throws: counting must never cost an applicant.
 */
export async function recordFunnel(kind: "apply" | "screen", target: string, events: string[]) {
  try {
    if (!target || target.length > 100) return;
    const form =
      kind === "apply"
        ? (await db.listing.findUnique({ where: { slug: target }, select: { job: { select: { archivedAt: true, forms: { where: { kind: "APPLICATION" }, select: { id: true, userId: true, questions: true } } } } } }))?.job
        : { archivedAt: null, forms: await db.form.findMany({ where: { slug: target, job: { archivedAt: null } }, select: { id: true, userId: true, questions: true } }) };
    const f = form && !form.archivedAt ? form.forms[0] : null;
    if (!f) return;
    const ids = new Set(readQuestions(f.questions).map((q) => q.id));
    const clean = Array.from(new Set(events)).filter((e) => e === "open" || e === "start" || (e.startsWith("q:") && ids.has(e.slice(2))));
    for (const e of clean.slice(0, 45)) await bump(f.userId, f.id, e);
  } catch {
    // A count is never worth an error.
  }
}

/** A form was sent. Called where the submission is saved, so a repeat of the same send isn't counted twice. */
export async function countSent(userId: string, formId: string) {
  try {
    await bump(userId, formId, "sent");
  } catch {
    // As above.
  }
}

/**
 * How far people got through one form over the last `days` days: opened,
 * started, reached each question in order, sent. lostBefore is how many of
 * those who reached the question before it never reached it; the biggest is
 * named, since that's the question to look at.
 */
export async function formFunnel(userId: string, formId: string, opts: { days?: number; now?: Date } = {}) {
  const days = Math.min(Math.max(opts.days ?? 30, 1), 365);
  const form = await db.form.findFirst({ where: { id: formId, userId, job: { archivedAt: null } }, select: { id: true, questions: true } });
  if (!form) return null;
  const since = new Date(today(opts.now).getTime() - (days - 1) * DAY);
  const rows = await db.formFunnel.groupBy({ by: ["event"], where: { userId, formId: form.id, day: { gte: since } }, _sum: { count: true } });
  const n = (e: string) => rows.find((r) => r.event === e)?._sum.count ?? 0;
  const opened = n("open");
  const started = n("start");
  const sent = n("sent");
  let before = started;
  const questions = readQuestions(form.questions).map((q) => {
    const reached = n(`q:${q.id}`);
    const lostBefore = Math.max(0, before - reached);
    before = reached;
    return { id: q.id, label: q.label, reached, lostBefore };
  });
  const lostAtSend = Math.max(0, before - sent);
  const worst = [...questions].sort((a, b) => b.lostBefore - a.lostBefore)[0];
  return {
    days,
    opened,
    started,
    sent,
    questions,
    /** Reached the last question but didn't send. */
    lostAtSend,
    biggestDrop: worst && worst.lostBefore > 0 && worst.lostBefore >= lostAtSend ? { questionId: worst.id, label: worst.label, lost: worst.lostBefore } : null,
    note: opened < 20 ? "Fewer than 20 people opened this form in the period; too few to say much." : null,
  };
}
