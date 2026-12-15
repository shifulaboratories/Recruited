import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { found } from "@/lib/found";
import { baseUrl, requireSeat } from "@/lib/auth";
import { listTeam, reaches } from "@/lib/data/team";
import { ROLE_LABEL, seesEverything } from "@/lib/team";
import { listReferences } from "@/lib/data/references";
import { applicationNeighbors, getApplication, TIERS } from "@/lib/data/applications";
import { readFilters } from "@/lib/data/views";
import { KeyNav } from "@/components/key-nav";
import { DecisionBar } from "@/components/decision-bar";
import { boardByKey } from "@/lib/boards";
import { filePath } from "@/lib/data/uploads";
import type { StyleSignal } from "@/lib/provenance";
import type { KnockoutResult } from "@/lib/forms";
import {
  acceptProposal,
  addInterviewAction,
  addNote,
  addScorecardAction,
  scorecardLinkAction,
  deleteApplicantAction,
  deleteMessageDraft,
  draftFromTemplateAction,
  deleteReferenceAction,
  offerTimesAction,
  requestReferenceAction,
  shareApplicantAction,
  toggleProbe,
  markMessageSent,
  recordOfferAction,
  saveMessageDraft,
  rebookAction,
  debriefCallAction,
  checkInAction,
  sendMessageAction,
  scheduleMessageAction,
  setInterviewStatus,
  setOfferStatusAction,
  setTier,
  mergeApplicantsAction,
} from "@/server/actions";
import { isBlind, maskedName } from "@/lib/blind";
import { BlindToggle } from "@/components/blind-toggle";
import { ActionForm, AskClaude, CopyButton, DateTimeInput, LocalTime, When } from "@/components/forms";
import { interviewsAndOffers, offerPath } from "@/lib/data/interviews";
import { textingStatus } from "@/lib/data/texting";
import { KitCard } from "@/components/kit";
import { OFFER_TERM_LABEL, RECOMMENDATION_LABEL, RECOMMENDATIONS } from "@/lib/scorecards";
import { KIND_LABEL, MAILTO_SAFE_LENGTH, MESSAGE_KINDS, mailtoLink } from "@/lib/messages";
import { ArrivalBar, OriginBadge, ProvenanceBar, QualifiedChip, StyleBadge, TierChip, tierTone } from "@/components/provenance";
import { Avatar, Icon, SectionHead } from "@/components/ui";
import { RecordedVideo } from "@/components/video-answer";
import { Story } from "@/components/story";
import { getMailbox } from "@/lib/data/mailbox";
import { listTemplates } from "@/lib/data/templates";
import { applicantTimeline, type TimelineEvent } from "@/lib/data/timeline";
import { statusPath } from "@/lib/applicant-status";

function minutes(ms: number) {
  const m = Math.round(ms / 60000);
  return m < 1 ? "under a minute" : `${m} minute${m === 1 ? "" : "s"}`;
}

export default async function ApplicationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  // The filters the list was opened with, so J and K walk the same list.
  const { query, options: filtered } = readFilters(await searchParams);
  const { seat, userId, person } = await requireSeat();
  if (seat.panelId) redirect("/interviews");
  if (!(await reaches(seat, { applicationId: id }))) notFound();
  // A hiring manager reads, moves, tiers, notes and interviews; messages, offers, references and sharing are for owners and recruiters.
  const full = seesEverything(seat.role);
  // One round of reads, side by side: none of them needs another's answer.
  // found(): a missing applicant is a 404, whichever read notices first.
  const [a, io, refs, mail, saved, timeline, { members }, base, near, texts] = await found(Promise.all([
    getApplication(userId, id, { jobIds: seat.jobIds }),
    interviewsAndOffers(userId, id, person.id),
    listReferences(userId, id),
    getMailbox(userId),
    full ? listTemplates(userId) : Promise.resolve([]),
    applicantTimeline(userId, id, { full }),
    listTeam(userId),
    baseUrl(),
    // The same order as the Applicants list (A tier first), narrowed by its filters when you came from one.
    applicationNeighbors(userId, id, { ...filtered, jobIds: seat.jobIds }),
    full ? textingStatus(userId) : Promise.resolve({ connected: false as const, whatsapp: false, sms: false }),
  ]));
  // Blind debrief: every round with a scorecard has filed, so the team can make the call.
  const debriefRounds = io.interviews.filter((i) => i.status !== "CANCELLED");
  const debriefReady = debriefRounds.some((i) => i.scorecards.length > 0) && debriefRounds.every((i) => i.debrief.complete);
  const rebooked = (round: number) => io.interviews.some((i) => i.round > round);
  const history = timeline.reverse();
  const latestOffer = io.offers.at(-1);
  const board = a.listing ? `${boardByKey(a.listing.board)?.name ?? a.listing.board} · listing ${a.listing.variant}` : a.source || "added by hand";
  const tone = tierTone(a.effectiveTier);
  // Blind review: a stand-in name and no contact details where you rank; messages and the delete box still use the real ones.
  const blind = await isBlind();
  const shownName = blind ? maskedName(a.id) : a.candidate.name;
  const hrefOf = (other: string | null) => (other ? (query ? `/applications/${other}?${query}` : `/applications/${other}`) : null);
  const prevHref = hrefOf(near.prev);
  const nextHref = hrefOf(near.next);
  return (
    <div className="space-y-6">
      <div className="rise flex flex-wrap items-center justify-between gap-3">
        <Link href={`/jobs/${a.job.id}`} className="inline-flex items-center gap-1 text-[12.5px] text-rt-muted hover:text-rt-foreground">
          <Icon name="chevron" size={13} className="rotate-180" />
          {a.job.title}
        </Link>
        <Link href={`/packet/${a.id}`} className="ml-auto text-[12.5px] text-rt-muted hover:text-rt-foreground" title="Everything on one page, to print or save as a PDF">
          Print packet
        </Link>
        {near.position && near.count > 1 && (
          <nav aria-label="Other applicants" className="flex items-center gap-1 text-[12.5px] text-rt-muted">
            <span className="mr-1" title="J and K move between applicants">
              {near.position} of {near.count}
              {query ? (
                <>
                  {" "}
                  in{" "}
                  <Link href={`/applications?${query}`} className="underline decoration-rt-border underline-offset-2 hover:text-rt-foreground">
                    your filter
                  </Link>
                </>
              ) : null}
            </span>
            {prevHref ? (
              <Link href={prevHref} className="btn btn-quiet text-xs" aria-label="Previous applicant (K)">
                Previous
              </Link>
            ) : (
              <span className="btn btn-quiet text-xs opacity-50" aria-disabled="true">Previous</span>
            )}
            {nextHref ? (
              // Fetched whole in the background, so J lands at once. Only next: reviews
              // mostly go forward, and each prefetch is a full page render on the server.
              <Link href={nextHref} prefetch className="btn btn-quiet text-xs" aria-label="Next applicant (J)">
                Next
              </Link>
            ) : (
              <span className="btn btn-quiet text-xs opacity-50" aria-disabled="true">Next</span>
            )}
            <KeyNav prev={prevHref} next={nextHref} />
          </nav>
        )}
      </div>

      <header className="card rise p-5 sm:p-6 flex flex-wrap items-center gap-5" style={{ boxShadow: tone ? `var(--rt-shadow-card), inset 0 3px 0 ${tone}` : undefined }}>
        <Avatar name={shownName} tone={tone} size={52} />
        <div className="flex-1 min-w-[220px] space-y-1">
          <h1 className="h-page">{shownName}</h1>
          <p className="text-rt-muted text-[13px] flex flex-wrap items-center gap-x-3 gap-y-1">
            {!blind && (
              <>
            <a className="hover:text-rt-foreground inline-flex items-center gap-1.5" href={`mailto:${a.candidate.email}`}>
              <Icon name="mail" size={13} />
              {a.candidate.email}
            </a>
            {a.candidate.otherEmails.length > 0 && <span title="Addresses merged into this applicant">also {a.candidate.otherEmails.join(", ")}</span>}
            {a.candidate.phone && <span>{a.candidate.phone}</span>}
            {a.candidate.links.map((l) => (
              <a key={l} href={l} className="link inline-flex items-center gap-1" target="_blank" rel="noreferrer">
                <Icon name="link" size={12} />
                {l.replace(/^https?:\/\//, "").slice(0, 40)}
              </a>
            ))}
              </>
            )}
            <a className="hover:text-rt-foreground inline-flex items-center gap-1" href={statusPath(a.screenToken)} target="_blank" rel="noreferrer" title="The page this applicant sees about their own application">
              <Icon name="link" size={12} />
              Their status page
            </a>
          </p>
          <p className="text-[12px] text-rt-faint">
            Applied <When date={a.appliedAt} /> via {board}
            {a.referredBy ? `, referred by ${a.referredBy}` : ""}
          </p>
          {a.withdrawnAt && (
            <p className="text-[12.5px] text-rt-foreground">
              <span className="chip mr-2">Withdrew</span>
              They withdrew on {a.withdrawnAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })} from their status page. Interviews still to come were cancelled.
            </p>
          )}
          {a.alsoAppliedTo.length > 0 && (
            <p className="text-[12px] text-rt-muted">
              Also applied to{" "}
              {a.alsoAppliedTo.map((o, i) => (
                <span key={o.applicationId}>
                  {i > 0 && (i === a.alsoAppliedTo.length - 1 ? " and " : ", ")}
                  <Link className="link" href={`/applications/${o.applicationId}`}>
                    {o.jobTitle}
                  </Link>{" "}
                  <span className="text-rt-faint">({o.stage.toLowerCase()})</span>
                </span>
              ))}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <TierChip tier={a.effectiveTier} proposal={a.tierIsProposal} rank={a.proposal?.rank} />
          <QualifiedChip qualified={a.qualified} />
          {a.points && (
            <span className="chip" title="From the points per answer on the job's forms: a starting rank, not a verdict" style={{ ["--tone" as string]: "var(--rt-muted)" }}>
              {a.points.score} of {a.points.max} points
            </span>
          )}
          {a.poolConsent && (
            <span className="chip" title="They ticked the box on the apply form to be considered for later roles" style={{ ["--tone" as string]: "var(--rt-success)" }}>
              <span className="dot" />
              Open to other roles
            </span>
          )}
          <BlindToggle on={blind} />
        </div>
      </header>

      <Story
        input={{
          board,
          appliedAt: a.appliedAt,
          referredBy: a.referredBy,
          provenance: a.provenance,
          answers: a.submissions.reduce((n, x) => n + x.answers.length, 0),
          durationMs: a.submissions[0]?.durationMs ?? null,
          qualified: a.qualified,
          tier: a.effectiveTier,
          tierIsProposal: a.tierIsProposal,
          stage: a.stage,
          step: a.step,
          withdrawn: !!a.withdrawnAt,
          interviews: io.interviews.map((i) => ({ scheduledAt: i.scheduledAt, status: i.status, title: i.title })),
          offer: latestOffer ? { status: latestOffer.status } : null,
        }}
      />

      <DecisionBar
        applicationId={a.id}
        name={shownName}
        steps={a.jobSteps}
        stepId={a.stepId}
        tier={a.tier}
        tierReason={a.tierReason}
        tierBy={a.tierBy}
        canMessage={full}
        snoozedUntil={a.snoozedUntil?.toISOString() ?? null}
      />

      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
      {/* Sticky, but never taller than the window: a keyboard reaching the last control in it can always see it (WCAG 2.4.11). */}
      <aside aria-label="Decide and share" className="space-y-4 lg:sticky lg:top-6 lg:order-2 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto lg:overscroll-contain lg:-m-1 lg:p-1">
        <section className="card rise p-5 space-y-3" style={{ ["--i" as string]: 1 }}>
          <div className="flex items-center gap-2">
            <h2 className="h-section flex-1">Tier</h2>
            <TierChip tier={a.effectiveTier} proposal={a.tierIsProposal} rank={a.proposal?.rank} />
          </div>
          <p className="text-[12px] text-rt-faint">
            {a.tier ? `Decided${a.tierBy === "mcp" ? " through Claude" : ""}. ` : "Not decided yet. "}A: worth a call this week. B: if the A&apos;s run out. C: not this time.
          </p>
          {a.tierReason && <p className="text-rt-muted text-[13px]">{a.tierReason}</p>}
          {a.proposal && !(a.tier === a.proposal.tier && a.tierReason === a.proposal.reason) && (
            <div className="inset p-3 space-y-2.5">
              <div className="flex items-center gap-2">
                <Icon name="sparkle" size={13} className="text-rt-ai" />
                <span className="text-[12.5px] font-medium flex-1">Claude proposes</span>
                <TierChip tier={a.proposal.tier} proposal rank={a.proposal.rank} />
              </div>
              <p className="text-rt-muted text-[13px]">{a.proposal.reason}</p>
              <div className="flex gap-2">
                {a.tier !== a.proposal.tier && (
                  <form action={acceptProposal.bind(null, a.id)}>
                    <button className="btn btn-primary text-xs">Accept {a.proposal.tier}</button>
                  </form>
                )}
                {a.tier && (
                  <form action={setTier.bind(null, a.id, null)}>
                    <button className="btn btn-quiet text-xs">Clear my tier</button>
                  </form>
                )}
              </div>
            </div>
          )}
        </section>

        <section className="card rise p-5 space-y-3" style={{ ["--i" as string]: 2 }}>
          <h2 className="h-section">How the answers arrived</h2>
          <ProvenanceBar r={a.provenance} />
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-rt-muted">
            <span className="inline-flex items-center gap-1.5" style={{ ["--tone" as string]: "var(--rt-typed)" }}><span className="dot" />Typed</span>
            <span className="inline-flex items-center gap-1.5" style={{ ["--tone" as string]: "var(--rt-pasted)" }}><span className="dot" />Pasted</span>
            <span className="inline-flex items-center gap-1.5" style={{ ["--tone" as string]: "var(--rt-ai)" }}><span className="dot" />Likely AI</span>
          </div>
          <p className="text-[11.5px] text-rt-faint leading-snug">
            What the browser saw, not proof of who wrote it. Style labels misfire on second-language writers and grammar tools; ask on the call.
          </p>
        </section>

        <section className="card rise p-5 space-y-3" style={{ ["--i" as string]: 3 }}>
          <div className="flex items-center gap-2">
            <h2 className="h-section flex-1">Ask on the call</h2>
            {a.probes.length > 0 && (
              <span className="text-[11.5px] text-rt-faint tabular">
                {a.probes.filter((p) => p.asked).length} of {a.probes.length} asked
              </span>
            )}
          </div>
          {a.probes.length === 0 ? (
            <div className="space-y-1">
              <AskClaude prompt={`Prepare me for the call with ${shownName}.`} compact />
              <p className="text-[12.5px] text-rt-muted">It writes follow-up questions aimed at the answers worth a second look.</p>
            </div>
          ) : (
            <ol className="space-y-2.5">
              {a.probes.map((p, i) => (
                <li key={i} className={`flex gap-2.5 ${p.asked ? "opacity-60" : ""}`}>
                  <form action={toggleProbe.bind(null, a.id, i, !p.asked)}>
                    <button
                      aria-label={p.asked ? "Mark not asked" : "Mark asked"}
                      aria-pressed={p.asked}
                      className={`mt-0.5 w-[18px] h-[18px] rounded-md grid place-items-center ${p.asked ? "bg-rt-primary text-rt-on-primary" : "inset"}`}
                    >
                      {p.asked && (
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
                          <path d="M20 6 9 17l-5-5" />
                        </svg>
                      )}
                    </button>
                  </form>
                  <div className="min-w-0 space-y-0.5">
                    <p className={`text-[13.5px] leading-snug ${p.asked ? "line-through decoration-rt-faint" : ""}`}>{p.question}</p>
                    {p.why && <p className="text-[11.5px] text-rt-faint leading-snug">{p.why}</p>}
                    {p.note && <p className="text-[12px] text-rt-muted">They said: {p.note}</p>}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        {full && (
        <section className="card rise p-5 space-y-3" style={{ ["--i" as string]: 4 }}>
          <div className="flex items-center gap-2">
            <h2 className="h-section flex-1">Share</h2>
            <form action={shareApplicantAction.bind(null, a.id, !a.sharePath)}>
              <button className={`btn text-xs ${a.sharePath ? "" : "btn-primary"}`}>{a.sharePath ? "Turn off" : "Make a link"}</button>
            </form>
          </div>
          {a.sharePath ? (
            <div className="space-y-2">
              <code className="block text-[11.5px] inset px-2.5 py-2 break-all">{`${base}${a.sharePath}`}</code>
              <div className="flex items-center gap-2">
                <CopyButton text={`${base}${a.sharePath}`} label="Copy link" />
                <a className="text-xs link" href={a.sharePath} target="_blank" rel="noreferrer">
                  Preview
                </a>
              </div>
              <p className="text-[11.5px] text-rt-faint leading-snug">Anyone with the link sees the answers, how they arrived, the tier and scorecards. Never the email, phone, notes or files.</p>
            </div>
          ) : (
            <p className="text-[12.5px] text-rt-muted">A read-only link for a co-founder or hiring manager without an account.</p>
          )}
        </section>
        )}
      </aside>

      <div className="space-y-10 min-w-0 lg:order-1">
      {a.handoff && (
        <section className="card rise p-5 space-y-2" aria-labelledby="handoff" style={{ boxShadow: "var(--rt-shadow-card), inset 3px 0 0 var(--rt-tier-a)" }}>
          <div className="flex items-baseline gap-3">
            <h2 id="handoff" className="h-section flex-1">After the hire</h2>
            <span className="text-[12px] text-rt-faint tabular">
              {a.handoff.done} of {a.handoff.of} done
            </span>
          </div>
          <ul className="space-y-1.5 text-[13px]">
            {a.handoff.items.map((i) => (
              <li key={i.key} className="flex gap-2">
                <span aria-hidden className={i.done ? "text-rt-tier-a" : "text-rt-faint"}>
                  {i.done ? "✓" : "○"}
                </span>
                <span className={i.done ? "text-rt-muted" : ""}>
                  {i.label}
                  {!i.done && <span className="text-rt-muted">. {i.how}</span>}
                  <span className="sr-only">{i.done ? " (done)" : " (not yet)"}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[11.5px] text-rt-faint leading-snug">Worked out from what&apos;s recorded: the offer, messages and the job. Nothing here sends anything.</p>
        </section>
      )}
      {a.checkIns && (
        <section className="card p-5 space-y-3" aria-labelledby="checkins">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2 id="checkins" className="h-section flex-1">Check-ins</h2>
            <span className="text-[12px] text-rt-faint">How it&apos;s going at 30, 60 and 90 days. Listing reports count who stays.</span>
          </div>
          <ul className="space-y-2 text-[13px]">
            {a.checkIns.map((c) => (
              <li key={c.day} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-mono text-[11px] uppercase tracking-wide text-rt-muted w-14">{c.day} days</span>
                {c.outcome ? (
                  <span>
                    {{ STAYING: "Staying", AT_RISK: "At risk", LEFT: "Left" }[c.outcome as "STAYING" | "AT_RISK" | "LEFT"]}
                    {c.note && <span className="text-rt-muted"> · {c.note}</span>}
                  </span>
                ) : (
                  <span className="text-rt-faint">
                    {c.dueAt <= new Date() ? "Due since" : "Due"} <When date={c.dueAt} />
                  </span>
                )}
              </li>
            ))}
          </ul>
          <details className="text-sm">
            <summary className="btn btn-quiet text-xs cursor-pointer">Record a check-in</summary>
            <ActionForm action={checkInAction} submit="Save check-in" className="pt-3">
              <input type="hidden" name="applicationId" value={a.id} />
              <div className="grid gap-3 sm:grid-cols-2">
                <select name="day" className="field" defaultValue={String(a.checkIns.find((c) => !c.outcome)?.day ?? 90)} aria-label="Which check-in">
                  <option value="30">30 days</option>
                  <option value="60">60 days</option>
                  <option value="90">90 days</option>
                </select>
                <select name="outcome" className="field" defaultValue="STAYING" aria-label="How it's going">
                  <option value="STAYING">Staying, going well</option>
                  <option value="AT_RISK">At risk</option>
                  <option value="LEFT">Left</option>
                </select>
              </div>
              <textarea className="field min-h-16" name="note" placeholder="What you've seen, briefly." />
            </ActionForm>
          </details>
        </section>
      )}
      {blind && a.signals.notes.length > 0 && <p className="text-[12.5px] text-rt-faint">Worth a closer look is hidden in blind review, since it names people.</p>}
      {!blind && a.signals.notes.length > 0 && (
        <section className="card rise p-5 space-y-2" aria-labelledby="worth-a-look">
          <h2 id="worth-a-look" className="h-section">Worth a closer look</h2>
          <ul className="space-y-1.5 text-[13px]">
            {a.signals.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          {(a.signals.copiedAnswers.length > 0 || a.signals.sharedContact.length > 0) && (
            <p className="text-[12px] text-rt-muted">
              Compare with{" "}
              {Array.from(new Map([...a.signals.copiedAnswers.flatMap((c) => c.sameAs), ...a.signals.sharedContact].map((o) => [o.applicationId, o])).values()).map((o, i, all) => (
                <span key={o.applicationId}>
                  {i > 0 && (i === all.length - 1 ? " and " : ", ")}
                  <Link className="link" href={`/applications/${o.applicationId}`}>
                    {o.name}
                  </Link>
                </span>
              ))}
              .
            </p>
          )}
          <p className="text-[11.5px] text-rt-faint leading-snug">Observations, not proof. Each has an innocent reading; ask about it on the call.</p>
          {full &&
            a.signals.sharedContact.map((o) => (
              <details key={o.applicationId} className="text-[12.5px]">
                <summary className="cursor-pointer text-rt-muted">Same person as {o.name}? Merge them</summary>
                <ActionForm action={mergeApplicantsAction.bind(null, a.id, o.applicationId)} submit={`Merge ${o.name} into ${a.candidate.name}`} className="pt-2">
                  <p className="text-rt-muted">
                    Only when you know it&apos;s one person under two addresses. {o.name}&apos;s applications, answers, notes, messages and interviews move here, {a.candidate.name}&apos;s name and email stay, and {o.name}&apos;s address is kept so their replies still file. This can&apos;t be undone.
                  </p>
                </ActionForm>
              </details>
            ))}
        </section>
      )}
      <span id="answers" className="block scroll-mt-16" aria-hidden="true" />
      {a.submissions.length === 0 && <p className="card p-5 text-rt-muted">No forms filled in yet.</p>}

      {a.submissions.map((s) => {
        const failed = (s.failedKnockouts as KnockoutResult[]) ?? [];
        return (
          <section key={s.id} className="space-y-3">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h2 className="h-section">{s.form.name}</h2>
              <span className="text-xs text-rt-faint">
                <When date={s.submittedAt} time /> · took {minutes(s.durationMs)}
                {!s.recorded && " · not recorded (the page's script didn't run)"}
              </span>
            </div>
            {failed.length > 0 && (
              <div className="text-[12.5px] text-rt-muted inset px-3 py-2">
                Missed {failed.length === 1 ? "a must-have" : `${failed.length} must-haves`}:{" "}
                {failed.map((f) => `${f.label} (answered "${f.answer}", needs ${f.expected})`).join("; ")}
              </div>
            )}
            <ul className="space-y-3">
              {s.answers.map((x) => {
                const signals = (x.style.signals as StyleSignal[]) ?? [];
                const written = x.origin !== "UNKNOWN" || signals.length > 0;
                const hl = x.style.score >= 0.5 ? "hl-ai" : x.origin === "PASTED" || x.origin === "INJECTED" ? "hl-pasted" : "";
                return (
                  <li key={x.questionId} className="card rise p-5 space-y-3">
                    <div className="text-[12.5px] font-medium text-rt-muted">{x.question}</div>
                    {x.files.length > 0 ? (
                      <div className="flex flex-wrap gap-3">
                        {x.files.map((f) => (
                          <a key={f.id} href={f.mimeType.startsWith("video/") ? undefined : filePath(f.id)} target="_blank" rel="noreferrer" className="block group w-full">
                            {f.mimeType.startsWith("video/") ? (
                              <RecordedVideo src={filePath(f.id)} className="w-full max-w-[520px] aspect-video rounded-lg bg-black" />
                            ) : f.mimeType.startsWith("image/") && f.mimeType !== "image/heic" ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={filePath(f.id)} alt={f.filename} loading="lazy" decoding="async" className="max-h-56 max-w-full rounded border border-rt-border" />
                            ) : (
                              <span className="btn text-xs">Open {f.mimeType === "application/pdf" ? "PDF" : "file"}</span>
                            )}
                            <span className="block text-xs text-rt-muted mt-1 group-hover:text-rt-foreground">
                              {f.filename} · {Math.max(1, Math.round(f.size / 1024))} KB
                            </span>
                          </a>
                        ))}
                      </div>
                    ) : (
                      <div className="whitespace-pre-wrap text-[14.5px] leading-relaxed">
                        {x.answer ? <span className={`rounded-sm ${hl}`}>{x.answer}</span> : <span className="text-rt-faint">No answer</span>}
                      </div>
                    )}
                    {written && x.answer && (
                      <div className="space-y-2 pt-1">
                        <ArrivalBar pastedShare={x.pastedShare} ai={x.style.score >= 0.5} />
                        <div className="flex flex-wrap items-center gap-2">
                          <OriginBadge origin={x.origin} />
                          <StyleBadge score={x.style.score} label={x.style.label} />
                          <span className="text-xs text-rt-muted">{x.summary}</span>
                        </div>
                        {x.timeSpent && (
                          <p className="text-xs text-rt-muted" title="Time with the answer box in focus. Reading the brief or drafting elsewhere doesn't count here.">
                            <span className="font-medium text-rt-foreground">Work sample time:</span> {x.timeSpent.summary}
                          </p>
                        )}
                        {signals.length > 0 && (
                          <details className="text-xs text-rt-muted">
                            <summary className="cursor-pointer text-rt-ai hover:underline">Why the style label says that</summary>
                            <ul className="list-disc pl-4 mt-1">
                              {signals.map((sig) => (
                                <li key={sig.key}>
                                  {sig.label}: {sig.evidence}
                                </li>
                              ))}
                            </ul>
                            <p className="mt-1 text-rt-faint">
                              Style signals are hints, not proof. They misfire on second-language writers and people who use grammar tools.
                            </p>
                          </details>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <section id="interviews" className="space-y-3 scroll-mt-16">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className="h-section">Interviews</h2>
          {io.panel.scorecards > 0 && (
            <span className="text-xs text-rt-muted">
              {io.panel.yes} yes, {io.panel.no} no across {io.panel.scorecards} scorecard{io.panel.scorecards === 1 ? "" : "s"}
              {io.panel.strongNo && " · someone said strong no; read why before deciding"}
              {io.panel.split && !io.panel.strongNo && " · the panel is split"}
            </span>
          )}
        </div>
        {io.interviews.length === 0 && <p className="text-[13px] text-rt-faint">No interviews yet. Ask Claude to schedule one, or add it below.</p>}
        {io.interviews.map((iv) => (
          <div key={iv.id} className={`card p-5 space-y-3 ${iv.status === "CANCELLED" ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-mono text-[11px] uppercase tracking-wide text-rt-muted">Round {iv.round}</span>
              <span className="font-medium">{iv.title}</span>
              <span className="text-xs text-rt-muted">
                {iv.scheduledAt ? <LocalTime iso={iv.scheduledAt.toISOString()} /> : iv.bookingPath ? `Waiting for them to pick one of ${iv.slots.length} times` : "No time set"}
                {iv.durationMin ? ` · ${iv.durationMin} min` : ""} · {iv.format.replace("_", " ")}
                {iv.interviewers && ` · with ${iv.interviewers}`}
              </span>
              {iv.memberIds.length > 0 && (
                <span className="text-xs text-rt-faint">
                  Panel: {iv.memberIds.map((mid) => members.find((m) => m.id === mid)).filter(Boolean).map((m) => m!.name || m!.email).join(", ")}
                </span>
              )}
            </div>
            {iv.kit && <KitCard kit={iv.kit} />}
            {iv.scheduledAt && iv.status === "SCHEDULED" && (
              <a className="text-xs link" href={`/files/interview/${iv.id}`} download>
                Add to your calendar
              </a>
            )}
            {iv.location && (
              <div className="text-xs">
                {/^https?:\/\//.test(iv.location) ? (
                  <a className="link" href={iv.location} target="_blank" rel="noreferrer">
                    {iv.location}
                  </a>
                ) : (
                  <span className="text-rt-muted">{iv.location}</span>
                )}
              </div>
            )}
            {iv.bookingPath && (
              <div className="inset p-3 space-y-2">
                <p className="text-[12.5px] text-rt-muted">
                  Offered:{" "}
                  {iv.slots.map((t, k) => (
                    <span key={t.toISOString()}>
                      {k > 0 && ", "}
                      <LocalTime iso={t.toISOString()} />
                    </span>
                  ))}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <CopyButton text={`${base}${iv.bookingPath}`} label="Copy booking link" />
                  <span className="text-[11.5px] text-rt-faint">They see these in their own time zone and pick one.</span>
                </div>
              </div>
            )}
            {iv.status === "SCHEDULED" && !iv.scheduledAt && !iv.bookingPath && (
              <details className="text-sm">
                <summary className="btn btn-quiet text-xs cursor-pointer">Let them pick a time</summary>
                <ActionForm action={offerTimesAction} submit="Offer these times" className="pt-3">
                  <input type="hidden" name="applicationId" value={a.id} />
                  <input type="hidden" name="interviewId" value={iv.id} />
                  <p className="text-xs text-rt-faint">Times you&apos;re free, in your time zone. Leave any you don&apos;t need empty.</p>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <DateTimeInput name="slot" />
                    <DateTimeInput name="slot" />
                    <DateTimeInput name="slot" />
                  </div>
                </ActionForm>
              </details>
            )}
            <div className="seg" role="group" aria-label="Interview status">
              {(["SCHEDULED", "DONE", "CANCELLED", "NO_SHOW"] as const).map((st) => (
                <form key={st} action={setInterviewStatus.bind(null, a.id, iv.id, st)}>
                  <button aria-pressed={iv.status === st}>
                    {{ SCHEDULED: "Scheduled", DONE: "Done", CANCELLED: "Cancelled", NO_SHOW: "No-show" }[st]}
                  </button>
                </form>
              ))}
            </div>
            {iv.debrief.of > 0 && !iv.debrief.complete && (
              <p className="text-[12.5px] text-rt-muted">
                {iv.debrief.filed} of {iv.debrief.of} on the panel have filed. Verdicts show when everyone has, so nobody&apos;s call leans on another&apos;s
                {iv.debrief.waitingOn.length > 0 && `; waiting on ${iv.debrief.waitingOn.join(", ")}`}.
              </p>
            )}
            {iv.status === "NO_SHOW" && !rebooked(iv.round) && full && (
              <details className="text-sm">
                <summary className="btn text-xs cursor-pointer">Offer them new times</summary>
                <ActionForm action={rebookAction} submit="Open a new round" className="pt-3">
                  <input type="hidden" name="applicationId" value={a.id} />
                  <input type="hidden" name="interviewId" value={iv.id} />
                  <p className="text-xs text-rt-faint">A new round with the same details and a fresh booking link. Nothing is sent; you send them the link.</p>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <DateTimeInput name="slot" />
                    <DateTimeInput name="slot" />
                    <DateTimeInput name="slot" />
                  </div>
                </ActionForm>
              </details>
            )}
            {iv.scorecards.map((c) => (
              <div key={c.id} className="inset p-3 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-medium text-rt-foreground">{c.interviewer}</span>
                  <span className="font-mono uppercase tracking-wide text-rt-muted">{RECOMMENDATION_LABEL[c.recommendation]}</span>
                  {c.writtenBy === "mcp" && <span className="text-rt-faint">recorded through Claude</span>}
                </div>
                {c.ratings.length > 0 && (
                  <ul className="text-xs text-rt-muted space-y-0.5">
                    {c.ratings.map((r) => (
                      <li key={r.criterion}>
                        <span className="font-mono">{r.score}/4</span> {r.criterion}
                        {r.note && ` · ${r.note}`}
                      </li>
                    ))}
                  </ul>
                )}
                {c.summary && <p className="text-rt-muted whitespace-pre-wrap">{c.summary}</p>}
              </div>
            ))}
            {iv.status !== "CANCELLED" && (
              <details className="text-sm">
                <summary className="btn btn-quiet text-xs cursor-pointer">Add a scorecard</summary>
                <ActionForm action={addScorecardAction} submit="Save scorecard" className="pt-3">
                  <input type="hidden" name="applicationId" value={a.id} />
                  <input type="hidden" name="interviewId" value={iv.id} />
                  <input className="field" name="interviewer" placeholder="Interviewer" defaultValue={iv.memberIds.includes(person.id) ? person.name || person.email : ""} />
                  <select name="recommendation" className="field" defaultValue="YES">
                    {RECOMMENDATIONS.map((r) => (
                      <option key={r} value={r}>
                        {RECOMMENDATION_LABEL[r]}
                      </option>
                    ))}
                  </select>
                  <textarea className="field min-h-20" name="summary" placeholder="What you saw: evidence, not adjectives." />
                </ActionForm>
              </details>
            )}
            {iv.status !== "CANCELLED" && (
              <details className="text-sm">
                <summary className="btn btn-quiet text-xs cursor-pointer">Get a scorecard link for an interviewer</summary>
                <ActionForm action={scorecardLinkAction} submit="Make link" className="pt-3">
                  <input type="hidden" name="interviewId" value={iv.id} />
                  <p className="text-[12.5px] text-rt-muted">
                    They fill it in without an account, once, and don&apos;t see anyone else&apos;s verdict. Send it to them yourself.
                  </p>
                  <input className="field" name="interviewer" placeholder="Their name" />
                </ActionForm>
              </details>
            )}
          </div>
        ))}
        {a.debriefCall ? (
          <div className="card p-4 space-y-1" style={{ boxShadow: `var(--rt-shadow-card), inset 3px 0 0 ${a.debriefCall.call === "HIRE" ? "var(--rt-tier-a)" : "var(--rt-tier-c)"}` }}>
            <p className="text-sm">
              <span className="font-medium">Debrief: {a.debriefCall.call === "HIRE" ? "hire" : "no hire"}</span>
              <span className="text-rt-faint text-xs"> · {a.debriefCall.by}{a.debriefCall.at ? <>, <When date={a.debriefCall.at} /></> : null}</span>
            </p>
            {a.debriefCall.reason && <p className="text-rt-muted whitespace-pre-wrap text-[13px]">{a.debriefCall.reason}</p>}
          </div>
        ) : (
          debriefReady && (
            <details className="text-sm">
              <summary className="btn text-xs cursor-pointer">Make the debrief call</summary>
              <ActionForm action={debriefCallAction} submit="Record the call" className="pt-3">
                <input type="hidden" name="applicationId" value={a.id} />
                <p className="text-xs text-rt-faint">Everyone has filed. Record what the team decided and why; it moves nothing.</p>
                <select name="call" className="field" defaultValue="HIRE" aria-label="The call">
                  <option value="HIRE">Hire</option>
                  <option value="NO_HIRE">No hire</option>
                </select>
                <textarea className="field min-h-16" name="reason" placeholder="Why, in the team's words." />
              </ActionForm>
            </details>
          )
        )}
        <details className="text-sm">
          <summary className="btn btn-quiet text-xs cursor-pointer">Add an interview</summary>
          <ActionForm action={addInterviewAction} submit="Add round" className="pt-3">
            <input type="hidden" name="applicationId" value={a.id} />
            <input className="field" name="title" placeholder="Screening call, work sample review, final with the founder" />
            <div className="grid gap-3 sm:grid-cols-3">
              <DateTimeInput name="scheduledAt" />
              <input className="field" name="durationMin" type="number" min={5} max={600} placeholder="Minutes" />
              <select name="format" className="field" defaultValue="video">
                <option value="video">Video</option>
                <option value="phone">Phone</option>
                <option value="in_person">In person</option>
              </select>
            </div>
            <input className="field" name="interviewers" placeholder="Who they'll meet" />
            <input className="field" name="location" placeholder="Meeting link or address" />
            {members.length > 1 && (
              <fieldset className="space-y-1.5">
                <legend className="text-[12px] text-rt-muted">Teammates on the panel. An interviewer sees only the interviews they&apos;re on.</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {members.map((m) => (
                    <label key={m.id} className="inline-flex items-center gap-1.5 text-[13px]">
                      <input type="checkbox" name="memberId" value={m.id} />
                      {m.name || m.email} <span className="text-rt-faint text-[11.5px]">{ROLE_LABEL[m.role]}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </ActionForm>
        </details>
      </section>

      {full && (
      <>
      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className="h-section">References</h2>
          <span className="text-xs text-rt-faint">Four short questions on a link. Nothing is sent from here.</span>
        </div>
        {refs.length === 0 && <p className="text-[13px] text-rt-faint">No references yet. Ask Claude to request one, or add a referee below.</p>}
        {refs.map((r) => (
          <div key={r.id} className="card p-5 space-y-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-medium">{r.name}</span>
              {r.relation && <span className="text-xs text-rt-muted">{r.relation}</span>}
              <span className="chip" style={{ ["--tone" as string]: r.submittedAt ? "var(--rt-success)" : "var(--rt-faint)" }}>
                <span className="dot" />
                {r.submittedAt ? "Answered" : "Waiting"}
              </span>
              <span className="flex-1" />
              {!r.submittedAt && <CopyButton text={`${base}${r.path}`} label="Copy link" />}
              <form action={deleteReferenceAction.bind(null, a.id, r.id)}>
                <button className="text-xs text-rt-muted hover:text-rt-foreground px-1">Remove</button>
              </form>
            </div>
            {r.answers.length > 0 && (
              <dl className="space-y-2.5">
                {r.answers
                  .filter((x) => x.answer)
                  .map((x) => (
                    <div key={x.id}>
                      <dt className="text-[12.5px] font-medium text-rt-muted">{x.question}</dt>
                      <dd className="whitespace-pre-wrap text-[14px] leading-relaxed">{x.answer}</dd>
                    </div>
                  ))}
              </dl>
            )}
          </div>
        ))}
        <details className="text-sm">
          <summary className="btn btn-quiet text-xs cursor-pointer">Ask a referee</summary>
          <ActionForm action={requestReferenceAction} submit="Make the link" className="pt-3">
            <input type="hidden" name="applicationId" value={a.id} />
            <div className="grid gap-3 sm:grid-cols-2">
              <input className="field" name="name" placeholder="Referee's name" />
              <input className="field" name="email" type="email" placeholder="Their email (optional)" />
            </div>
            <input className="field" name="relation" placeholder="How they know them, e.g. manager at Acme, 2022 to 2024" />
          </ActionForm>
        </details>
      </section>

      <section className="space-y-3">
        <h2 className="h-section">Offer</h2>
        {!latestOffer && <p className="text-[13px] text-rt-faint">No offer yet.</p>}
        {[...io.offers].reverse().map((o) => {
          const latest = o.id === latestOffer?.id;
          return (
            <div key={o.id} className={`card p-5 space-y-2 ${latest ? "" : "opacity-70"}`}>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-mono text-[11px] uppercase tracking-wide text-rt-muted">Version {o.version}</span>
                <span className="font-medium">{o.title}</span>
                <span className="text-xs text-rt-muted">{o.status.toLowerCase()}</span>
                {o.changedFromPrevious.length > 0 && <span className="text-xs text-rt-faint">changed: {o.changedFromPrevious.map((k) => OFFER_TERM_LABEL[k as keyof typeof OFFER_TERM_LABEL] ?? k).join(", ")}</span>}
              </div>
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                {o.pay && (
                  <div>
                    <dt className="inline text-rt-muted">Pay </dt>
                    <dd className="inline">{o.pay}</dd>
                  </div>
                )}
                {o.startDate && (
                  <div>
                    <dt className="inline text-rt-muted">Starts </dt>
                    <dd className="inline">{o.startDate.toISOString().slice(0, 10)}</dd>
                  </div>
                )}
                {o.hours && (
                  <div>
                    <dt className="inline text-rt-muted">Hours </dt>
                    <dd className="inline">{o.hours}</dd>
                  </div>
                )}
                {o.respondBy && (
                  <div>
                    <dt className="inline text-rt-muted">Answer by </dt>
                    <dd className="inline">{o.respondBy.toISOString().slice(0, 10)}</dd>
                  </div>
                )}
              </dl>
              {o.terms && <p className="text-rt-muted whitespace-pre-wrap">{o.terms}</p>}
              {latest && o.warnings.map((w) => (
                <p key={w} className="text-[12px] text-rt-pasted">{w}</p>
              ))}
              {o.answeredBy === "applicant" && (
                <p className="text-[13px] text-rt-foreground">
                  {o.status === "ACCEPTED" ? `They accepted on their offer page${o.acceptedName ? `, typing "${o.acceptedName}"` : ""}` : "They declined on their offer page"}
                  {o.statusAt ? `, ${o.statusAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}.
                </p>
              )}
              {latest && o.token && (
                <p className="text-[12px] text-rt-faint">
                  <a className="link" href={offerPath(o.token)} target="_blank" rel="noreferrer">
                    Their offer page
                  </a>
                  {o.status === "DRAFT" ? ": it shows the terms once you mark this version extended." : ": where they read it and accept or decline."}
                </p>
              )}
              {latest && (
                <div className="seg" role="group" aria-label="Offer status">
                  {(["DRAFT", "EXTENDED", "ACCEPTED", "DECLINED", "WITHDRAWN"] as const).map((st) => {
                    // An offer whose respond-by date has gone can't be sent as it is; a new version with a later date can.
                    const expired = st === "EXTENDED" && o.status !== "EXTENDED" && !!o.respondBy && o.respondBy.getTime() + 86400_000 < Date.now();
                    return (
                      <form key={st} action={setOfferStatusAction.bind(null, a.id, o.id, st)}>
                        <button aria-pressed={o.status === st} disabled={expired} title={expired ? "Its respond-by date has passed. Change the terms to set a later one." : undefined}>
                          {st.charAt(0) + st.slice(1).toLowerCase()}
                        </button>
                      </form>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        <details className="text-sm">
          <summary className="btn btn-quiet text-xs cursor-pointer">{latestOffer ? "Change the terms (saves a new version)" : "Write an offer"}</summary>
          <ActionForm action={recordOfferAction} submit="Save version" className="pt-3">
            <input type="hidden" name="applicationId" value={a.id} />
            <p className="text-xs text-rt-faint">{latestOffer ? "Leave a field empty to keep it as it is." : "Leave a field empty if it isn't decided yet."}</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <input className="field" name="payAmount" inputMode="numeric" placeholder={latestOffer?.payAmount?.toLocaleString("en-US") ?? "Pay"} />
              <input className="field" name="payCurrency" placeholder={latestOffer?.payCurrency ?? "Currency"} />
              <select name="payPeriod" className="field" defaultValue="">
                <option value="">{latestOffer ? `per ${latestOffer.payPeriod}` : "Per…"}</option>
                <option value="hour">per hour</option>
                <option value="month">per month</option>
                <option value="year">per year</option>
              </select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs text-rt-muted space-y-1 block">
                Start date
                <input className="field" name="startDate" type="date" />
              </label>
              <label className="text-xs text-rt-muted space-y-1 block">
                Answer by
                <input className="field" name="respondBy" type="date" />
              </label>
            </div>
            <input className="field" name="hours" placeholder={latestOffer?.hours || "Hours and schedule"} />
            <textarea className="field min-h-20" name="terms" placeholder={latestOffer?.terms || "Anything else agreed: probation, equipment, leave."} />
          </ActionForm>
        </details>
      </section>

      <section id="messages" className="space-y-3 scroll-mt-16">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className="h-section">Messages</h2>
          <span className="text-xs text-rt-faint">
            {mail.connected
              ? `Send goes from ${mail.fromEmail}, your connected mailbox. Nothing goes out until you press it or tell Claude to send.`
              : "Open a draft in your own email, send it there, then mark it sent. Connect a mailbox in Settings to send from here."}
          </span>
        </div>
        {a.messages.length === 0 && <p className="text-[13px] text-rt-faint">Nothing sent yet. Ask Claude to draft a screening invite, an interview invite or a rejection, or write one below.</p>}
        {a.messages.map((m) => {
          const mailto = mailtoLink(a.candidate.email, m.subject, m.body);
          const draft = m.status === "DRAFT";
          const received = m.status === "RECEIVED";
          return (
            <div key={m.id} className={`card p-5 space-y-2 ${draft ? "outline-dashed outline-1 outline-rt-border" : ""} ${received ? "sm:ml-8" : ""}`}>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono uppercase tracking-wide text-rt-muted">{KIND_LABEL[m.kind]}</span>
                <span className={draft ? "text-rt-muted" : "text-rt-foreground"}>
                  {received ? (
                    <>
                      From {a.candidate.name.split(" ")[0] || "them"} · <When date={m.sentAt ?? m.createdAt} time />, read from your inbox
                    </>
                  ) : draft ? (
                    <>
                      Draft{m.writtenBy === "mcp" ? " from Claude" : ""} · <When date={m.createdAt} time />
                    </>
                  ) : (
                    <>
                      Sent <When date={m.sentAt ?? m.createdAt} time />
                      {m.sentVia === "mailbox" ? ` from ${mail.connected ? mail.fromEmail : "your mailbox"}` : m.sentVia === "twilio" ? ` by ${m.channel === "whatsapp" ? "WhatsApp" : "SMS"}` : ""}
                    </>
                  )}
                </span>
              </div>
              {draft && m.sendError && <p className="text-xs text-rt-destructive">Didn&apos;t send: {m.sendError}</p>}
              {m.interviewId && (draft ? mail.connected : m.sentVia === "mailbox") && (
                <p className="text-[11.5px] text-rt-faint">{draft ? "Sent from here, it carries a calendar invite for the interview." : "Went with a calendar invite."}</p>
              )}
              {m.subject && <div className="font-medium">{m.subject}</div>}
              <div className="whitespace-pre-wrap text-rt-muted">{m.body}</div>
              {draft && m.sendAt && (
                <p className="text-xs text-rt-foreground">
                  Goes out by itself <LocalTime iso={m.sendAt.toISOString()} />, from your mailbox.
                </p>
              )}
              {draft && m.channel !== "email" && (
                <div className="flex flex-wrap items-start gap-2 pt-1">
                  {texts.connected ? (
                    <ActionForm action={sendMessageAction} submit={`Send by ${m.channel === "whatsapp" ? "WhatsApp" : "SMS"} to ${a.candidate.phone || "their phone"}`}>
                      <input type="hidden" name="messageId" value={m.id} />
                      <input type="hidden" name="applicationId" value={a.id} />
                    </ActionForm>
                  ) : (
                    <span className="text-xs text-rt-faint">A {m.channel === "whatsapp" ? "WhatsApp" : "SMS"} draft. The owner connects Twilio in Settings to send these from here.</span>
                  )}
                </div>
              )}
              {draft && m.channel === "email" && mail.connected && (
                <div className="flex flex-wrap items-start gap-2 pt-1">
                  <ActionForm action={sendMessageAction} submit={`Send to ${a.candidate.email}`}>
                    <input type="hidden" name="messageId" value={m.id} />
                    <input type="hidden" name="applicationId" value={a.id} />
                  </ActionForm>
                  <ActionForm action={scheduleMessageAction} submit={m.sendAt ? "Don't send later" : "Send at 9am their time"}>
                    <input type="hidden" name="messageId" value={m.id} />
                    <input type="hidden" name="applicationId" value={a.id} />
                    {m.sendAt && <input type="hidden" name="cancel" value="1" />}
                  </ActionForm>
                </div>
              )}
              {draft && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {m.channel !== "email" ? (
                    <CopyButton text={m.body} label="Copy message" />
                  ) : mailto.length <= MAILTO_SAFE_LENGTH ? (
                    <a className="btn btn-primary text-xs" href={mailto}>
                      Open in email
                    </a>
                  ) : (
                    <>
                      <CopyButton text={m.body} label="Copy message" />
                      <span className="text-xs text-rt-faint">Too long to open in email directly; copy it into a new email to {a.candidate.email}.</span>
                    </>
                  )}
                  <form action={markMessageSent.bind(null, m.id)}>
                    <button className="btn text-xs">Mark sent</button>
                  </form>
                  <form action={deleteMessageDraft.bind(null, a.id, m.id)}>
                    <button className="text-xs text-rt-muted hover:text-rt-foreground px-2">Delete draft</button>
                  </form>
                </div>
              )}
            </div>
          );
        })}
        {saved.length > 0 && (
          <ActionForm action={draftFromTemplateAction} submit="Draft it" className="flex flex-wrap items-center gap-2 space-y-0">
            <input type="hidden" name="applicationId" value={a.id} />
            <select name="templateId" className="field w-auto" aria-label="Draft from a template" defaultValue="">
              <option value="" disabled>
                Draft from a template…
              </option>
              {saved.map((t) => (
                <option key={t.id} value={t.id}>
                  {KIND_LABEL[t.kind]}: {t.name}
                </option>
              ))}
            </select>
          </ActionForm>
        )}
        <details className="text-sm">
          <summary className="btn btn-quiet text-xs cursor-pointer">Write a message yourself</summary>
          <ActionForm action={saveMessageDraft} submit="Save draft" className="pt-3">
            <input type="hidden" name="applicationId" value={a.id} />
            <select name="kind" className="field" defaultValue="OTHER">
              {MESSAGE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
            {texts.connected && (
              <select name="channel" className="field" defaultValue="email" aria-label="Send by">
                <option value="email">By email</option>
                {texts.whatsapp && <option value="whatsapp">By WhatsApp{a.candidate.phone ? ` to ${a.candidate.phone}` : ""}</option>}
                {texts.sms && <option value="sms">By SMS{a.candidate.phone ? ` to ${a.candidate.phone}` : ""}</option>}
              </select>
            )}
            <input className="field" name="subject" placeholder="Subject (email only)" />
            <textarea className="field min-h-32" name="body" placeholder={`Hi ${a.candidate.name.split(/\s+/)[0]},`} />
          </ActionForm>
        </details>
      </section>

      </>
      )}

      <section className="space-y-3">
        <h2 className="h-section">Notes</h2>
        {a.notes.map((n) => (
          <div key={n.id} className="card p-4">
            <div className="whitespace-pre-wrap">{n.body}</div>
            <div className="text-xs text-rt-faint mt-1">
              {n.writtenBy === "mcp" ? "From Claude" : "You"} · <When date={n.at} time />
            </div>
          </div>
        ))}
        <ActionForm action={addNote} submit="Add note">
          <input type="hidden" name="applicationId" value={a.id} />
          <textarea id="new-note" className="field min-h-20" name="body" placeholder="A call summary, a reference, why you moved them. (N)" aria-label="New note" />
        </ActionForm>
      </section>

      <section id="history" className="space-y-3 scroll-mt-16">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className="h-section">History</h2>
          <span className="text-xs text-rt-faint">Everything that happened with {blind ? shownName : a.candidate.name.split(/\s+/)[0]}, newest first.</span>
        </div>
        <ol className="card p-5 space-y-3">{history.slice(0, 8).map((e, i) => <HistoryItem key={i} e={e} />)}</ol>
        {history.length > 8 && (
          <details className="text-sm">
            <summary className="btn btn-quiet text-xs cursor-pointer">Show the {history.length - 8} before that</summary>
            <ol className="card p-5 space-y-3 mt-3">{history.slice(8).map((e, i) => <HistoryItem key={i} e={e} />)}</ol>
          </details>
        )}
      </section>

      {full && (
      <section className="space-y-2">
        <h2 className="h-section">Their data</h2>
        <p className="text-[12.5px] text-rt-muted">
          If {a.candidate.name.split(/\s+/)[0]} asks what you hold about them, download it. It includes your notes and scorecards, so read it
          before you send it on.
        </p>
        <div className="flex flex-wrap items-start gap-2">
          <a className="btn text-xs" href={`/files/applicant/${a.id}`}>
            Download everything about them
          </a>
          {seat.role === "OWNER" && (
          <details className="text-sm">
            <summary className="btn btn-quiet text-xs cursor-pointer">Delete everything about them</summary>
            <ActionForm action={deleteApplicantAction} submit="Delete for good" className="pt-3">
              <input type="hidden" name="applicationId" value={a.id} />
              <p className="text-[12.5px] text-rt-muted">
                This deletes {a.candidate.name} and everything about them in this workspace: every application, answer, file, message, note,
                interview, offer and reference. It can&apos;t be undone. Type their name to confirm.
              </p>
              <input className="field" name="confirm" placeholder={a.candidate.name} autoComplete="off" />
            </ActionForm>
          </details>
          )}
        </div>
      </section>
      )}
      </div>
      </div>
    </div>
  );
}

const HISTORY_TONE: Record<TimelineEvent["kind"], string> = {
  applied: "var(--rt-primary)",
  form: "var(--rt-primary)",
  stage: "var(--rt-foreground)",
  tier: "var(--rt-ai)",
  message: "var(--rt-muted)",
  note: "var(--rt-muted)",
  interview: "var(--rt-success)",
  scorecard: "var(--rt-success)",
  offer: "var(--rt-pasted)",
  reference: "var(--rt-muted)",
};

function HistoryItem({ e }: { e: TimelineEvent }) {
  return (
    <li className="flex gap-3" style={{ ["--tone" as string]: HISTORY_TONE[e.kind] }}>
      <span className="dot mt-[7px] shrink-0" aria-hidden="true" />
      <div className="min-w-0 space-y-0.5">
        <p className={`text-[13.5px] leading-snug ${e.pending ? "text-rt-muted" : ""}`}>
          {e.anchor ? (
            <a href={`#${e.anchor}`} className="hover:underline">
              {e.text}
            </a>
          ) : (
            e.text
          )}
          {e.pending && <span className="text-rt-faint"> · waiting</span>}
        </p>
        {e.detail && <p className="text-[12.5px] text-rt-muted line-clamp-2 whitespace-pre-wrap">{e.detail}</p>}
        <p className="text-[11.5px] text-rt-faint">
          <LocalTime iso={e.at.toISOString()} />
          {e.by ? ` · ${e.by === "Claude" ? "through Claude" : e.by}` : ""}
        </p>
      </div>
    </li>
  );
}
