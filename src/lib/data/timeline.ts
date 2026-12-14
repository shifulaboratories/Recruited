import { db } from "@/lib/db";
import { requireApplication } from "@/lib/data/applications";
import { boardByKey } from "@/lib/boards";
import { KIND_LABEL } from "@/lib/messages";
import { panelState, RECOMMENDATION_LABEL } from "@/lib/scorecards";

/**
 * One applicant's history as a single feed: when they applied, each form,
 * each stage move, every message, note, interview, scorecard, offer and
 * reference, and the tier decisions, oldest first. Built on read from the rows
 * that already hold each thing, so nothing new is stored and nothing can drift.
 *
 * userId first; the application goes through requireApplication, which
 * excludes archived ones. `full` false leaves out what a hiring manager doesn't
 * see in the app: messages, offers and references.
 */

export type TimelineEvent = {
  at: Date;
  kind: "applied" | "form" | "stage" | "tier" | "message" | "note" | "interview" | "scorecard" | "offer" | "reference";
  /** One line, as a person would say it. */
  text: string;
  /** More detail: a note's words, a scorecard's summary, a message's subject. */
  detail?: string;
  /** "app", "mcp" or a name, when it's known who did it. */
  by?: string;
  /** Something still waiting: an unsent draft, an unanswered reference. */
  pending?: boolean;
  /** Where on the applicant page it lives. */
  anchor?: string;
};

const STAGE: Record<string, string> = { NEW: "New", SCREEN: "Screening", INTERVIEW: "Interview", OFFER: "Offer", HIRED: "Hired", REJECTED: "Rejected" };

export async function applicantTimeline(userId: string, applicationId: string, opts: { full?: boolean } = {}) {
  const full = opts.full ?? true;
  const a = await requireApplication(userId, applicationId);
  const row = await db.application.findFirstOrThrow({
    where: { id: a.id, userId },
    select: {
      createdAt: true,
      withdrawnAt: true,
      source: true,
      tier: true,
      tierAt: true,
      tierBy: true,
      tierReason: true,
      proposedTier: true,
      proposedAt: true,
      listing: { select: { board: true, variant: true } },
      submissions: { select: { createdAt: true, form: { select: { name: true, kind: true } } } },
      stageChanges: { select: { at: true, from: true, to: true } },
      notes: { select: { createdAt: true, body: true, writtenBy: true } },
      messages: full ? { select: { createdAt: true, sentAt: true, status: true, kind: true, subject: true, writtenBy: true, sentVia: true } } : false,
      interviews: {
        select: {
          createdAt: true,
          round: true,
          title: true,
          status: true,
          scheduledAt: true,
          memberIds: true,
          links: { select: { interviewer: true, scorecardId: true } },
          scorecards: { select: { createdAt: true, interviewer: true, recommendation: true, summary: true, writtenBy: true, memberId: true } },
        },
      },
      offers: full ? { select: { createdAt: true, version: true, status: true, statusAt: true } } : false,
      references: full ? { select: { createdAt: true, name: true, submittedAt: true } } : false,
    },
  });

  const out: TimelineEvent[] = [];
  const by = (w: string) => (w === "mcp" ? "Claude" : w === "app" ? "" : w);
  const where = row.listing ? `${boardByKey(row.listing.board)?.name ?? row.listing.board}, listing ${row.listing.variant}` : row.source || "added by hand";
  out.push({ at: row.createdAt, kind: "applied", text: `Applied via ${where}` });
  for (const s of row.submissions)
    if (s.form.kind === "SCREENING") out.push({ at: s.createdAt, kind: "form", text: `Filled in ${s.form.name || "the screening form"}` });
  if (row.withdrawnAt) out.push({ at: row.withdrawnAt, kind: "stage", text: "Withdrew from their status page" });
  for (const c of row.stageChanges) out.push({ at: c.at, kind: "stage", text: `Moved from ${STAGE[c.from]} to ${STAGE[c.to]}` });
  if (row.proposedTier && row.proposedAt) out.push({ at: row.proposedAt, kind: "tier", text: `Claude proposed ${row.proposedTier} tier` });
  if (row.tier && row.tierAt) out.push({ at: row.tierAt, kind: "tier", text: `Decided ${row.tier} tier`, detail: row.tierReason || undefined, by: by(row.tierBy) || undefined });
  for (const n of row.notes) out.push({ at: n.createdAt, kind: "note", text: "Note", detail: n.body, by: by(n.writtenBy) || undefined });
  for (const m of row.messages || []) {
    const label = KIND_LABEL[m.kind as keyof typeof KIND_LABEL] ?? m.kind;
    if (m.status === "RECEIVED") out.push({ at: m.sentAt ?? m.createdAt, kind: "message", text: "They replied", detail: m.subject || undefined, anchor: "messages" });
    else if (m.status === "SENT")
      out.push({ at: m.sentAt ?? m.createdAt, kind: "message", text: `${label} sent${m.sentVia === "mailbox" ? " from the mailbox" : ""}`, detail: m.subject || undefined, anchor: "messages" });
    else out.push({ at: m.createdAt, kind: "message", text: `${label} drafted`, detail: m.subject || undefined, by: by(m.writtenBy) || undefined, pending: true, anchor: "messages" });
  }
  for (const i of row.interviews) {
    out.push({ at: i.createdAt, kind: "interview", text: `Round ${i.round} set up: ${i.title}`, anchor: "interviews" });
    if (i.scheduledAt && i.scheduledAt.getTime() <= Date.now() && i.status !== "CANCELLED")
      out.push({ at: i.scheduledAt, kind: "interview", text: `Round ${i.round} ${i.status === "NO_SHOW" ? "missed: no-show" : "held"}: ${i.title}`, anchor: "interviews" });
    // Blind debrief: while the panel is still filing, the timeline says who filed, not what they said.
    const sealed = !panelState(i.memberIds, i.scorecards, i.links.map((l) => ({ interviewer: l.interviewer, used: !!l.scorecardId }))).complete;
    for (const c of i.scorecards)
      out.push({
        at: c.createdAt,
        kind: "scorecard",
        text: sealed ? `${c.interviewer} filed a scorecard for round ${i.round}` : `${c.interviewer} scored round ${i.round}: ${RECOMMENDATION_LABEL[c.recommendation]}`,
        detail: sealed ? undefined : c.summary || undefined,
        by: by(c.writtenBy) || undefined,
        anchor: "interviews",
      });
  }
  for (const o of row.offers || []) {
    out.push({ at: o.createdAt, kind: "offer", text: o.version === 1 ? "Offer written" : `Offer changed (version ${o.version})` });
    if (o.statusAt && o.status !== "DRAFT") out.push({ at: o.statusAt, kind: "offer", text: `Offer ${o.status.toLowerCase()}` });
  }
  for (const r of row.references || []) {
    out.push({ at: r.createdAt, kind: "reference", text: `Reference asked of ${r.name}`, pending: !r.submittedAt });
    if (r.submittedAt) out.push({ at: r.submittedAt, kind: "reference", text: `${r.name} answered the reference` });
  }
  return out.sort((x, y) => x.at.getTime() - y.at.getTime());
}
