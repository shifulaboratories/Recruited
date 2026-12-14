import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { found } from "@/lib/found";
import { baseUrl, requireSeat } from "@/lib/auth";
import { isConnected } from "@/lib/data/connections";
import { reaches, referralCode } from "@/lib/data/team";
import { seesEverything } from "@/lib/team";
import { formatPay, getJob } from "@/lib/data/jobs";
import { applyPath, listingReport } from "@/lib/data/listings";
import { listApplications, talentPool } from "@/lib/data/applications";
import { BOARDS, boardByKey, renderListing, toHtml } from "@/lib/boards";
import { readQuestions } from "@/lib/forms";
import { questionBank } from "@/lib/data/forms";
import { isBlind, maskedName } from "@/lib/blind";
import { addFromPoolAction, closeOutAction, createListingAction, duplicateJobAction, markListingPosted, setDemographicsSurvey, setEvergreen, setJobStatus, setListingStatus } from "@/server/actions";
import { closeOutJob, DEFAULT_CLOSEOUT } from "@/lib/data/closeout";
import { ActionForm, AskClaude, CopyButton } from "@/components/forms";
import { EditableForm } from "@/components/form-editor";
import { ImportApplicants } from "@/components/import-applicants";
import { AddApplicant } from "@/components/add-applicant";
import { Board } from "@/components/board";
import { StepEditor } from "@/components/step-editor";
import { Empty, Icon, PageHeader, SectionHead } from "@/components/ui";
import { StageChip } from "@/components/provenance";

function sourceLabel(source: string) {
  const [key, variant] = source.split(" ");
  const b = boardByKey(key);
  return b ? `${b.name}${variant ? ` · ${variant}` : ""}` : source;
}

export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ add?: string }> }) {
  const { id } = await params;
  const adding = (await searchParams).add === "1";
  const { person, seat, userId } = await requireSeat();
  if (seat.panelId) redirect("/interviews");
  if (!(await reaches(seat, { jobId: id }))) notFound();
  // Owners and recruiters run the job; a hiring manager sees it and moves applicants.
  const full = seesEverything(seat.role);
  // Side by side: each read needs only the id, which reaches() has already checked.
  // found(): a missing job is a 404, whichever read notices first.
  const [job, base, connected, report, { applications, total: everyone }] = await found(Promise.all([
    getJob(userId, id),
    baseUrl(),
    isConnected(person.id),
    listingReport(userId, id),
    listApplications(userId, { jobId: id, sort: "tier", limit: 500 }),
  ]));
  // Each teammate shares their own copy of an apply link; whoever applies through it counts as theirs.
  const refCode = await referralCode(userId, person.id);
  const byId = new Map(report.listings.map((r) => [r.listingId, r]));
  // An evergreen job is never filled by a hire; only closing it starts the close-out.
  const filled = job.status === "CLOSED" || (!job.evergreen && applications.some((a) => a.stage === "HIRED"));
  const loop = filled && full ? await closeOutJob(userId, job.id, { dryRun: true }) : null;
  const pending = loop?.wouldDraft ?? 0;
  const ask = full ? nextAsk(job.title, job.forms, applications) : null;
  const pool = full && job.status === "OPEN" ? await talentPool(userId, job.id, { limit: 8 }) : null;
  const blind = await isBlind();
  const bank = full ? (await questionBank(userId, { excludeJobId: job.id, limit: 100 })).questions.map((q) => q.question) : [];

  return (
    <div className="space-y-10">
      <div className="space-y-3">
        <Link href="/jobs" className="rise inline-flex items-center gap-1 text-[12.5px] text-rt-muted hover:text-rt-foreground">
          <Icon name="chevron" size={13} className="rotate-180" />
          Jobs
        </Link>
        <PageHeader
          eyebrow={<StageChip stage={job.status} />}
          title={job.title}
          sub={[job.evergreen ? "Always hiring" : "", job.team, job.location, job.workplace, formatPay(job)].filter(Boolean).join(" · ") || undefined}
          actions={
            !full ? undefined : (
              <div className="flex items-center gap-2">
                <form action={duplicateJobAction.bind(null, job.id)}>
                  <button className="btn btn-quiet" title="A new draft role with this one's description, rubric, stages, form and listings. Nobody who applied comes with it.">
                    Duplicate
                  </button>
                </form>
                {job.status !== "OPEN" ? (
                  <form action={setJobStatus.bind(null, job.id, "OPEN")}>
                    <button className="btn btn-primary">Open for applications</button>
                  </form>
                ) : (
                  <form action={setJobStatus.bind(null, job.id, "CLOSED")}>
                    <button className="btn">Close the role</button>
                  </form>
                )}
                <form action={setEvergreen.bind(null, job.id, !job.evergreen)}>
                  <button className="btn" title={job.evergreen ? "A hire will suggest closing the job and telling everyone else" : "For a role you fill again and again: a hire doesn't fill it"}>
                    {job.evergreen ? "Stop always hiring" : "Always hiring"}
                  </button>
                </form>
                <form action={setDemographicsSurvey.bind(null, job.id, !job.demographicsSurvey)}>
                  <button
                    className="btn"
                    title={
                      job.demographicsSurvey
                        ? "Stop offering the voluntary survey; answers already given stay counted"
                        : "For US roles: after applying, offer a voluntary demographics survey that reviewers never see; only counts are reported"
                    }
                  >
                    {job.demographicsSurvey ? "Stop the voluntary survey" : "Voluntary survey"}
                  </button>
                </form>
              </div>
            )
          }
        />
        {ask && (
          <div className="rise">
            <AskClaude prompt={ask} connected={connected} compact />
          </div>
        )}
      </div>

      <section>
        <SectionHead title="Pipeline" count={everyone}>
          <span className="text-[12px] text-rt-faint hidden sm:inline">Drag a card to move it. Tier order, A first.</span>
        </SectionHead>
        {everyone > applications.length && (
          <p className="text-[12.5px] text-rt-muted mb-3">
            The board shows the first {applications.length} by tier.{" "}
            <Link href={`/applications?job=${job.id}`} className="link">
              All {everyone} are on Applicants
            </Link>
            .
          </p>
        )}
        {applications.length === 0 ? (
          <Empty
            icon="board"
            illustration="people"
            title="Nobody yet"
            ask={job.listings.length ? "Import last week's applicants from this Indeed export." : `Post the ${job.title} role on LinkedIn.`}
            connected={connected}
            action={full ? { href: `/jobs/${job.id}?add=1#add`, label: "Or add someone by hand" } : undefined}
          />
        ) : (
          <Board
            steps={job.steps}
            cards={applications.map((a) => ({
              id: a.id,
              candidate: blind ? maskedName(a.id) : a.candidate,
              source: sourceLabel(a.source),
              stage: a.stage,
              stepId: a.stepId,
              tier: a.effectiveTier,
              proposal: a.tierIsProposal,
              rank: a.proposal?.rank ?? null,
              qualified: a.qualified,
              provenance: a.provenance,
            }))}
          />
        )}
        {full && (
        <details className="mt-3 text-sm group">
          <summary className="btn btn-quiet text-xs cursor-pointer">Change this job&apos;s stages</summary>
          <div className="card p-4 mt-2">
            <StepEditor jobId={job.id} steps={job.steps} custom={job.customSteps} />
          </div>
        </details>
        )}
        {full && (
        <details id="add" className="mt-3 text-sm group" open={adding || undefined}>
          <summary className="btn btn-quiet text-xs cursor-pointer">Add someone by hand</summary>
          <div className="card p-4 mt-2">
            <AddApplicant
              jobId={job.id}
              listings={job.listings.map((l) => ({ id: l.id, label: `${boardByKey(l.board)?.name ?? l.board} ${l.variant}: ${l.title}` }))}
            />
          </div>
        </details>
        )}
        {full && (
        <details className="mt-3 text-sm group">
          <summary className="btn btn-quiet text-xs cursor-pointer">Import applicants from a board export (CSV)</summary>
          <div className="card p-4 mt-2">
            <ImportApplicants
              jobId={job.id}
              listings={job.listings.map((l) => ({ id: l.id, label: `${boardByKey(l.board)?.name ?? l.board} ${l.variant}: ${l.title}` }))}
            />
          </div>
        </details>
        )}
      </section>

      {loop && pending > 0 && (
        <section className="card rise p-5 sm:p-6 space-y-4" style={{ boxShadow: "var(--rt-shadow-card), inset 3px 0 0 var(--rt-primary)" }}>
          <div className="space-y-1">
            <h2 className="h-section">Close the loop</h2>
            <p className="text-[13px] text-rt-muted">
              {pending} {pending === 1 ? "person hasn't" : "people haven't"} heard back:{" "}
              {loop.applicants
                .slice(0, 6)
                .map((x) => x.name)
                .join(", ")}
              {pending > 6 ? ` and ${pending - 6} more` : ""}. This saves a short, kind note for each as a draft on their page; nothing is sent until you send it.
            </p>
          </div>
          <details className="text-sm">
            <summary className="btn btn-primary text-xs cursor-pointer">Write the notes</summary>
            <ActionForm action={closeOutAction} submit={`Save ${pending} draft${pending === 1 ? "" : "s"}`} className="pt-3">
              <input type="hidden" name="jobId" value={job.id} />
              <input className="field" name="subject" defaultValue={DEFAULT_CLOSEOUT.subject} />
              <textarea className="field min-h-48" name="body" defaultValue={DEFAULT_CLOSEOUT.body} />
              <p className="text-[11.5px] text-rt-faint">
                {"{first_name}"}, {"{job}"}, {"{at_company}"} and {"{from}"} are filled in for each person.
              </p>
              <label className="flex items-center gap-2 text-[13px] text-rt-muted">
                <input type="checkbox" name="moveToRejected" defaultChecked /> Move them to Not this time
              </label>
              {job.status !== "CLOSED" && (
                <label className="flex items-center gap-2 text-[13px] text-rt-muted">
                  <input type="checkbox" name="closeJob" /> Close the role and its listings
                </label>
              )}
            </ActionForm>
          </details>
        </section>
      )}

      <section>
        <SectionHead title="Listings" count={job.listings.length}>
          {full && (
            <details className="relative">
              <summary className="btn text-xs cursor-pointer">New listing</summary>
              <div className="card absolute right-0 z-30 mt-2 w-[min(480px,calc(100vw-32px))] p-4 shadow-[var(--rt-shadow-raised)]">
                <ActionForm action={createListingAction.bind(null, job.id)} submit="Make the listing">
                  <select className="field" name="board" defaultValue="careers" aria-label="Board">
                    {BOARDS.map((b) => (
                      <option key={b.key} value={b.key}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                  <input className="field" name="title" defaultValue={job.title} placeholder="The title on the board" required aria-label="Title" />
                  <textarea
                    className="field min-h-40 text-[13px]"
                    name="body"
                    defaultValue={job.description}
                    placeholder="What the board shows, in markdown. It's formatted for the board you picked when you copy it."
                    aria-label="Listing text"
                  />
                  <label className="flex items-center gap-2 text-[13px] text-rt-muted">
                    <input type="checkbox" name="live" /> Mark it live now. Its apply link works as a draft too; only a live careers listing shows on your careers page.
                  </label>
                </ActionForm>
              </div>
            </details>
          )}
        </SectionHead>
        {report.referrals.length > 0 && (
          <p className="text-[12.5px] text-rt-muted mb-3">
            Referred by the team:{" "}
            {report.referrals.map((r) => `${r.name} ${r.applicants}${r.aTier ? ` (${r.aTier} A tier${r.hired ? `, ${r.hired} hired` : ""})` : r.hired ? ` (${r.hired} hired)` : ""}`).join(", ")}.
          </p>
        )}
        {job.listings.length === 0 ? (
          <Empty icon="link" illustration="launch" title="No listings yet" ask={`Write a listing for ${job.title} on OnlineJobs.ph and one on LinkedIn.`} connected={connected} />
        ) : (
          <div className="grid lg:grid-cols-2 gap-3">
            {job.listings.map((l, i) => {
              const url = `${base}${applyPath(l.slug)}`;
              const r = byId.get(l.id);
              const paste = renderListing(l.board, l.title, l.body, url);
              const stats: [string, number | string, string?][] = [
                ["Applied", r?.applicants ?? 0],
                ["Met must-haves", r?.qualified ?? 0],
                ["A tier", r?.tiers.A ?? 0, "var(--rt-tier-a)"],
                ["Interviewed", r?.reachedInterview ?? 0],
              ];
              return (
                <article key={l.id} className="card rise p-5 space-y-4 min-w-0" style={{ ["--i" as string]: i }}>
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="eyebrow">
                        {boardByKey(l.board)?.name ?? l.board} · listing {l.variant}
                      </p>
                      <p className="font-medium truncate mt-0.5">{l.title}</p>
                    </div>
                    {report.best?.listingId === l.id && (
                      <span
                        className="chip"
                        style={{ ["--tone" as string]: "var(--rt-tier-a)" }}
                        title={`Leads on ${report.best.by}.${report.best.note ? ` ${report.best.note}` : ""}`}
                      >
                        <span className="dot" />
                        {report.best.confident ? "Best so far" : "Leading"}
                      </span>
                    )}
                    <StageChip stage={l.status} />
                  </div>
                  <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {stats.map(([k, v, tone]) => (
                      <div key={k} className="inset px-2.5 py-2">
                        <dd className="text-[18px] font-semibold tabular leading-tight" style={tone ? { color: tone } : undefined}>
                          {v}
                        </dd>
                        <dt className="text-[10.5px] text-rt-faint leading-tight mt-0.5">{k}</dt>
                      </div>
                    ))}
                  </dl>
                  {r?.costPerATier != null && (
                    <p className="text-[12px] text-rt-muted">
                      {report.currency} {r.costPerATier.toLocaleString("en-US")} per A-tier applicant
                    </p>
                  )}
                  {report.nextTest?.from?.listingId === l.id && (
                    <p className="text-[12px] text-rt-muted">
                      <span className="font-medium text-rt-foreground">{report.nextTest.action === "pause" ? "Consider pausing:" : report.nextTest.action === "wait" ? "Too early to call:" : `Test variant ${report.nextTest.variant} next:`}</span> {report.nextTest.why}
                    </p>
                  )}
                  <div className="flex items-center gap-2 inset px-2.5 py-1.5">
                    <Icon name="link" size={13} className="text-rt-faint" />
                    <code className="text-[11.5px] text-rt-muted truncate flex-1 min-w-0">{url}</code>
                    <CopyButton text={url} label="Copy" />
                    {l.status === "LIVE" && <CopyButton text={`${url}?ref=${refCode}`} label="Copy my referral link" />}
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    <CopyButton text={paste.title} label="Copy title" />
                    <CopyButton text={paste.body} label={`Copy ${paste.format === "html" ? "HTML" : "text"} to paste`} />
                    <div className="flex-1" />
                    {l.status === "LIVE" && l.externalUrl && (
                      <a className="link text-xs" href={l.externalUrl} target="_blank" rel="noreferrer">
                        On the board
                      </a>
                    )}
                    {!full ? null : l.status !== "LIVE" ? (
                      <details className="text-sm">
                        <summary className="btn text-xs cursor-pointer">I posted it</summary>
                        <ActionForm action={markListingPosted.bind(null, l.id)} submit="Mark live" className="pt-2 min-w-[260px]">
                          <label className="block space-y-1">
                            <span className="text-rt-muted text-xs">Its address on the board (optional)</span>
                            <input className="field" name="url" type="url" placeholder="https://" defaultValue={l.externalUrl} />
                          </label>
                        </ActionForm>
                      </details>
                    ) : (
                      <form action={setListingStatus.bind(null, l.id, "PAUSED")}>
                        <button className="btn btn-quiet text-xs">Pause</button>
                      </form>
                    )}
                  </div>
                  {paste.warnings.length > 0 && (
                    <ul className="text-[12px] text-rt-pasted space-y-1">
                      {paste.warnings.map((w) => (
                        <li key={w} className="flex gap-1.5">
                          <span className="dot mt-1.5" style={{ ["--tone" as string]: "var(--rt-pasted)" }} />
                          {w}
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {pool && pool.total > 0 && (
        <section aria-labelledby="talent-pool">
          <SectionHead title="Past applicants worth another look" count={pool.total} />
          <p className="text-[12.5px] text-rt-muted mb-3">
            Strong in another job (tier A or B, or interviewed), not hired there, and not in this one yet. Adding them sends nothing; invite them from their page.
          </p>
          <ul className="card divide-y divide-rt-border overflow-hidden text-[13px]">
            {pool.people.map((p) => (
              <li key={p.applicationId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                <Link className="font-medium hover:underline" href={`/applications/${p.applicationId}`}>
                  {p.name}
                </Link>
                <span className="text-rt-muted">
                  {p.appliedFor}
                  {p.tier ? ` · ${p.tierDecided ? "" : "proposed "}${p.tier}` : ""}
                  {p.reached === "INTERVIEW" || p.reached === "OFFER" ? ` · reached ${p.reached === "OFFER" ? "an offer" : "interview"}` : ""}
                </span>
                <span className="flex-1" />
                <ActionForm action={addFromPoolAction.bind(null, job.id, p.applicationId)} submit="Add to this job">
                  {null}
                </ActionForm>
              </li>
            ))}
          </ul>
          {pool.total > pool.people.length && (
            <p className="text-[12px] text-rt-faint mt-2">
              {pool.total - pool.people.length} more. Ask Claude for the talent pool for {job.title} to see them all.
            </p>
          )}
        </section>
      )}

      <div className="grid lg:grid-cols-2 gap-6 items-start">
        <section>
          <SectionHead title="Forms" count={job.forms.length} />
          {/*
            One list, keyed so the application form keeps its place: when the first save
            makes it, the editor stays mounted and can say it saved, instead of being
            swapped for a new card mid-save.
          */}
          <div className="space-y-3">
            {(job.forms.some((f) => f.kind === "APPLICATION") ? job.forms : [null, ...job.forms]).map((f) => {
              const questions = f ? readQuestions(f.questions) : [];
              return (
                <div key={!f || f.kind === "APPLICATION" ? "application" : f.id} className="card p-5">
                  {f ? (
                    <div className="flex items-center gap-2 mb-3">
                      <Icon name="form" size={15} className="text-rt-faint" />
                      <span className="font-medium flex-1">{f.name}</span>
                      <span className="chip chip-mono">{f.kind.toLowerCase()}</span>
                    </div>
                  ) : null}
                  <EditableForm jobId={job.id} formId={f?.id ?? null} questions={questions} canEdit={full} bank={bank}>
                    {f ? (
                      <ol className="space-y-2">
                        {questions.map((q, qi) => (
                          <li key={q.id} className="flex gap-3 text-[13px]">
                            <span className="font-mono text-[11px] text-rt-faint pt-0.5 w-4 text-right tabular">{qi + 1}</span>
                            <span className="flex-1 text-rt-muted">{q.label}</span>
                            {q.knockout && (
                              <span className="chip shrink-0" style={{ ["--tone" as string]: "var(--rt-primary)" }}>
                                must-have
                              </span>
                            )}
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="text-rt-muted">No application form yet, so the apply page asks only for a name and email.</p>
                    )}
                  </EditableForm>
                </div>
              );
            })}
          </div>
        </section>

        <section className="space-y-6">
          {job.rubric && (
            <div>
              <SectionHead title="What makes an A" />
              <p className="card p-5 text-rt-muted whitespace-pre-wrap" style={{ boxShadow: "var(--rt-shadow-card), inset 3px 0 0 var(--rt-tier-a)" }}>
                {job.rubric}
              </p>
            </div>
          )}
          {job.description && (
            <div>
              <SectionHead title="Description" />
              <article
                className="card p-5 space-y-3 text-rt-muted [&_h2]:text-rt-foreground [&_h2]:font-semibold [&_h3]:text-rt-foreground [&_h3]:font-medium [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_a]:text-rt-primary"
                dangerouslySetInnerHTML={{ __html: toHtml(job.description) }}
              />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/**
 * The one thing worth asking Claude on this job right now, as a line to copy.
 * In order: a form to write, applicants nobody has tiered, C-tier applicants
 * still waiting, a screening form for the shortlist. None when nothing fits.
 */
function nextAsk(
  title: string,
  forms: { kind: string }[],
  apps: { stage: string; effectiveTier: string | null }[],
): string | null {
  const open = apps.filter((a) => a.stage !== "REJECTED" && a.stage !== "HIRED");
  if (!forms.some((f) => f.kind === "APPLICATION")) return `Write a short application form for the ${title} role.`;
  if (open.some((a) => !a.effectiveTier)) return `Rank the new applicants for ${title}.`;
  if (open.some((a) => a.effectiveTier === "C")) return `Draft kind rejections for the C tier on ${title}.`;
  if (open.some((a) => a.effectiveTier === "A") && !forms.some((f) => f.kind === "SCREENING")) return `Write a screening form for the A tier on ${title}.`;
  return null;
}
