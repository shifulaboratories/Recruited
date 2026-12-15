import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSeat } from "@/lib/auth";
import { seesEverything } from "@/lib/team";
import { arrivalsByDay, formatPay, listJobs } from "@/lib/data/jobs";
import { applicationCounts, mentionsFor, STAGES } from "@/lib/data/applications";
import { listInterviews } from "@/lib/data/interviews";
import { boardByKey } from "@/lib/boards";
import { createJob, decideApprovalAction, dismissChecklistAction, loadSampleAction, savePlanLineAction, setPlanLineStatusAction } from "@/server/actions";
import { hiringPlan } from "@/lib/data/plan";
import { listApprovals } from "@/lib/data/approvals";
import { gettingStarted, teammateWelcome } from "@/lib/data/onboarding";
import { WelcomeCard } from "@/components/welcome-card";
import { isConnected } from "@/lib/data/connections";
import { dailyBrief } from "@/lib/data/brief";
import { hiringReport } from "@/lib/data/reports";
import { STARTERS } from "@/lib/starters";
import { ActionForm, AskClaude, When } from "@/components/forms";
import { Collapsible } from "@/components/collapsible";
import { Empty, Icon, Stat } from "@/components/ui";
import { Illustration } from "@/components/illustrations";
import { STAGE_LABEL, STAGE_TONE, StageChip } from "@/components/provenance";
import { recentToolCalls } from "@/lib/data/activity";
import { toolsByName } from "@/lib/mcp/tools";

export const metadata = { title: "Jobs" };

const WEEK = 7 * 24 * 60 * 60 * 1000;

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  // /jobs?new=1 (the quick switcher's "New role") opens the new-role form.
  const opening = (await searchParams).new === "1";
  const { person: user, workspace, seat, userId } = await requireSeat();
  if (seat.panelId) redirect("/interviews");
  const full = seesEverything(seat.role);
  const now = new Date();
  const owner = seat.role === "OWNER";
  const [jobs, counts, interviews, brief, start, connected, report, welcome, recent, arrivals, mentions] = await Promise.all([
    listJobs(userId, { jobIds: seat.jobIds }),
    applicationCounts(userId, { jobIds: seat.jobIds, now }),
    listInterviews(userId, { from: now.toISOString(), to: new Date(now.getTime() + WEEK).toISOString(), status: "SCHEDULED", jobIds: seat.jobIds }),
    // The brief covers the whole workspace, so a hiring manager doesn't get it.
    full ? dailyBrief(userId, { now }) : null,
    owner ? gettingStarted(userId, user.id) : null,
    isConnected(user.id),
    full ? hiringReport(userId, { now }) : null,
    owner ? null : teammateWelcome(user.id),
    // What assistants changed, workspace-wide, so only seats that see everything get it.
    full ? recentToolCalls(userId, 20) : [],
    arrivalsByDay(userId, { jobIds: seat.jobIds, now }),
    // Notes that @mention you: yours alone, so every seat that sees applicants gets them.
    mentionsFor(userId, user.id, { jobIds: seat.jobIds, now }),
  ]);
  const [plan, waiting] = await Promise.all([full ? hiringPlan(userId) : [], owner ? listApprovals(userId, { status: "PENDING" }) : []]);
  const planOpen = plan.filter((l) => l.state === "PLANNED");
  const today = [
    ...mentions.map((m) => ({
      icon: "note" as const,
      tone: "var(--rt-primary)",
      title: `${m.by}${m.viaClaude ? " (through Claude)" : ""} mentioned you on ${m.candidate}`,
      sub: `${m.job} · ${m.excerpt.replace(/\s+/g, " ")}`,
      href: `/applications/${m.applicationId}#new-note`,
    })),
    ...(brief ? todayItems(brief) : []),
  ];
  const { thisWeek, aTierOpen: aTier, undecided } = counts;
  // "Owner" was the name instances made before the setup screen gave everyone their own.
  const first = user.name === "Owner" ? "" : user.name?.split(/\s+/)[0];
  const realJobs = jobs.filter((j) => !j.sample);
  const openCount = jobs.filter((j) => j.status === "OPEN").length;

  return (
    <div className="space-y-8">
      <header className="relative -mx-4 sm:-mx-6 md:-mx-10 -mt-4 sm:-mt-6 md:-mt-10 px-4 sm:px-6 md:px-10 pt-8 md:pt-12 pb-2 overflow-hidden">
        <div className="aurora" aria-hidden="true">
          <i />
          <i />
        </div>
        <div className="relative flex flex-wrap items-end gap-4">
          <div className="flex-1 min-w-[240px] space-y-1.5">
            <p className="eyebrow rise">{now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</p>
            <h1 className="h-page text-[30px]">{first ? <>Good to see you, <span className="shine">{first}</span>.</> : "What you're hiring for"}</h1>
            <p className="text-rt-muted rise" style={{ ["--i" as string]: 1 }}>
              {realJobs.length
                ? `${openCount} open role${openCount === 1 ? "" : "s"}, ${undecided} tier${undecided === 1 ? "" : "s"} waiting on you.`
                : full
                  ? "Post your first role and get an apply link to share, in about two minutes."
                  : "Your roles show up here once they're shared with you."}
            </p>
          </div>
          {full && (
            <div className="flex flex-wrap gap-2 rise" style={{ ["--i" as string]: 2 }}>
              <Link href="/start" className="btn btn-primary">
                <Icon name="jobs" size={14} /> Post a role
              </Link>
            </div>
          )}
        </div>
      </header>

      {start && !start.dismissed && start.remaining > 0 && (
        // While the Post your first role card is up, the checklist leaves out the same step.
        <Checklist steps={full && realJobs.length === 0 ? start.steps.filter((x) => x.key !== "role") : start.steps} connected={connected} />
      )}
      {welcome && !welcome.dismissed && seat.role !== "OWNER" && <WelcomeCard role={seat.role} connected={welcome.connected} company={workspace.companyName} />}

      {full && realJobs.length === 0 && <FirstRole sample={jobs.length > 0} owner={owner} />}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-tour="stats">
        <Stat i={1} label="Applied this week" value={thisWeek} hint={`${counts.total} in all`} />
        <Stat i={2} label="A tier, still open" value={aTier} tone="var(--rt-tier-a)" hint="worth a call" />
        <Stat i={3} label="Waiting on you" value={undecided} tone={undecided ? "var(--rt-primary)" : undefined} hint="proposed tiers to accept or change" />
        <Stat i={4} label="Interviews, next 7 days" value={interviews.length} hint={interviews[0]?.scheduledAt ? `next: ${interviews[0].candidate}` : "none booked"} />
      </div>

      {today.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-baseline gap-3">
            <h2 className="h-section">Today</h2>
            {full && <AskClaude prompt="What needs me today?" compact />}
            {brief && brief.snoozed > 0 && (
              <span className="text-[12px] text-rt-faint">
                {brief.snoozed} snoozed {brief.snoozed === 1 ? "applicant is" : "applicants are"} left off until they wake.
              </span>
            )}
          </div>
          <ul className="card rise divide-y divide-rt-border overflow-hidden" style={{ ["--i" as string]: 5 }}>
            {today.map((t, k) => (
              <li key={k}>
                <Link href={t.href} className="flex items-center gap-3 px-4 py-3 hover:bg-rt-subtle transition-colors">
                  <span className="inset grid place-items-center w-8 h-8 shrink-0" style={{ color: t.tone }}>
                    <Icon name={t.icon} size={15} />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[13.5px] font-medium truncate">{t.title}</span>
                    <span className="block text-[12px] text-rt-muted truncate">{t.sub}</span>
                  </span>
                  <Icon name="chevron" size={14} className="text-rt-faint" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {waiting.length > 0 && <Approvals rows={waiting} />}

      <section className="space-y-3" data-tour="roles">
        <div className="flex items-center gap-3">
          <h2 className="h-section">Roles</h2>
          <div className="flex-1" />
          {full && plan.length === 0 && (
            <details className="relative">
              <summary className="btn btn-quiet text-xs cursor-pointer">Plan a hire</summary>
              <div className="card absolute right-0 z-30 mt-2 w-[min(420px,calc(100vw-32px))] p-4 shadow-[var(--rt-shadow-raised)]">
                <PlanForm />
              </div>
            </details>
          )}
          {full && (
          <details className="relative group" open={opening || undefined}>
            <summary className="btn btn-quiet text-xs cursor-pointer">Write one from scratch</summary>
            <div className="card absolute right-0 z-30 mt-2 w-[min(420px,calc(100vw-32px))] p-4 shadow-[var(--rt-shadow-raised)]">
              <ActionForm action={createJob} submit="Create job">
                <label className="block space-y-1">
                  <span className="text-[12px] text-rt-muted">Start from</span>
                  <select className="field" name="starter" defaultValue="" aria-label="Start from">
                    <option value="">A blank role</option>
                    {STARTERS.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.name}: {s.blurb}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="text-[11.5px] text-rt-faint -mt-1">A starter writes the description, a short form and draft listings. Pay, hours and must-haves stay yours to set.</p>
                <input className="field" name="title" placeholder="Job title (a starter fills one in)" />
                <div className="grid grid-cols-2 gap-2">
                  <select className="field" name="employmentType" defaultValue="" aria-label="Type">
                    <option value="">Type: full time, or the starter&apos;s</option>
                    <option value="full_time">Full time</option>
                    <option value="part_time">Part time</option>
                    <option value="contract">Contract</option>
                    <option value="internship">Internship</option>
                    <option value="temporary">Temporary</option>
                  </select>
                  <select className="field" name="workplace" defaultValue="" aria-label="Workplace">
                    <option value="">Where: remote, or the starter&apos;s</option>
                    <option value="remote">Remote</option>
                    <option value="hybrid">Hybrid</option>
                    <option value="onsite">On site</option>
                  </select>
                </div>
                <input className="field" name="location" placeholder="Where, e.g. Philippines, or Manila" />
                <fieldset className="space-y-1.5">
                  <legend className="text-[12px] text-rt-muted mb-1">Pay, as the applicant will see it. Leave it blank if it isn&apos;t settled.</legend>
                  <div className="grid grid-cols-[1fr_1fr_76px] gap-2">
                    <input className="field" name="salaryMin" inputMode="decimal" placeholder="From" aria-label="Pay from" />
                    <input className="field" name="salaryMax" inputMode="decimal" placeholder="To" aria-label="Pay to" />
                    <input className="field uppercase" name="salaryCurrency" defaultValue="USD" maxLength={3} aria-label="Currency" />
                  </div>
                  <select className="field" name="salaryPeriod" defaultValue="month" aria-label="Per">
                    <option value="hour">per hour</option>
                    <option value="month">per month</option>
                    <option value="year">per year</option>
                  </select>
                </fieldset>
                <textarea className="field min-h-24" name="description" placeholder="Description (markdown). Claude can write this for you." />
                {planOpen.length > 0 && (
                  <select className="field" name="planLineId" defaultValue="" aria-label="From the hiring plan">
                    <option value="">Not on the hiring plan</option>
                    {planOpen.map((l) => (
                      <option key={l.id} value={l.id}>
                        Plan: {l.title}{l.quarter ? ` (${l.quarter})` : ""}
                      </option>
                    ))}
                  </select>
                )}
              </ActionForm>
            </div>
          </details>
          )}
        </div>

        {jobs.length === 0 ? (
          full ? (
            <Empty icon="jobs" title="No roles yet" note="Post a role above, or tell Claude who you need." illustration="roles" />
          ) : (
            <Empty icon="jobs" title="No roles shared with you yet" note="The workspace's owner chooses which jobs you see." illustration="roles" />
          )
        ) : (
          <div className="grid md:grid-cols-2 gap-3">
            {jobs.map((j, idx) => {
              const live = j.listings.filter((l) => l.status === "LIVE");
              const boards = [...new Set(j.listings.map((l) => boardByKey(l.board)?.name ?? l.board))];
              const active = STAGES.filter((s) => s !== "REJECTED");
              return (
                <Link
                  key={j.id}
                  href={`/jobs/${j.id}`}
                  className="card card-link spot rise p-5 flex flex-col gap-4 min-w-0"
                  style={{ ["--i" as string]: idx + 5 }}
                >
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-[15px] tracking-tight truncate">
                        {j.title}
                      </div>
                      <div className="text-rt-muted text-[12.5px] truncate">{[formatPay(j), j.location].filter(Boolean).join(" · ") || "Pay not set yet"}</div>
                    </div>
                    <StageChip stage={j.status} />
                  </div>

                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-[28px] font-semibold tracking-tight tabular leading-none">{j.applicants}</span>
                      <span className="text-rt-muted text-[12.5px]">applicant{j.applicants === 1 ? "" : "s"}</span>
                      <Spark days={arrivals[j.id]} />
                      {j.stages.NEW > 0 && (
                        <span className="chip ml-auto" style={{ ["--tone" as string]: "var(--rt-primary)" }}>
                          {j.stages.NEW} new
                        </span>
                      )}
                    </div>
                    {/* Where everyone is, as one bar: hue turns as people advance. */}
                    <div className="mt-3 flex h-2 gap-0.5 rounded-full overflow-hidden bg-rt-subtle" aria-hidden="true">
                      {active.map((s, si) =>
                        j.stages[s] ? (
                          <div key={s} className="draw" style={{ flex: j.stages[s], background: STAGE_TONE[s], ["--i" as string]: si }} />
                        ) : null,
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-rt-muted tabular">
                      {active.map((s) => (
                        <span key={s} className="inline-flex items-center gap-1.5" style={{ ["--tone" as string]: STAGE_TONE[s] }}>
                          <span className="dot" />
                          {STAGE_LABEL[s]} {j.stages[s]}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-3 border-t border-rt-border text-[12px] text-rt-muted">
                    <Icon name="link" size={13} />
                    <span className="truncate">
                      {boards.length ? boards.join(", ") : "No listings yet"}
                      {j.listings.length > 0 && <span className="text-rt-faint"> · {live.length} live</span>}
                    </span>
                    <Icon name="chevron" size={14} className="ml-auto text-rt-faint" />
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {plan.length > 0 && <Plan lines={plan} />}
      {report && report.applied > 0 && <Report r={report} />}
      {recent.length > 0 && <Recent calls={recent} />}
    </div>
  );
}

/**
 * The way in for a workspace with no real role yet: the wizard, one button
 * away. With the sample loaded it says so, so nobody mistakes Maya's
 * applicants for their own.
 */
function FirstRole({ sample, owner }: { sample: boolean; owner: boolean }) {
  return (
    <section className="card spot rise relative overflow-hidden p-6 sm:p-7" style={{ boxShadow: "var(--rt-shadow-raised)" }} aria-labelledby="first-role">
      <div className="glow" aria-hidden="true" />
      <div className="relative grid sm:grid-cols-[1fr_auto] gap-6 items-center">
        <div className="space-y-2">
          <p className="eyebrow">Two minutes, no Claude needed</p>
          <h2 id="first-role" className="text-[20px] font-semibold tracking-tight">Post your first role</h2>
          <p className="text-rt-muted text-[13.5px] max-w-lg">
            Say who you need, what it pays and where you&apos;ll post it. You get a live apply link to share, and a listing written for each board.
            {sample && " The sample role below is made up, so you can click around first."}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Link href="/start" className="btn btn-primary">
              Start <Icon name="right" size={14} />
            </Link>
            {owner && !sample && (
              <form action={loadSampleAction}>
                <button className="btn btn-quiet text-xs">Or look around a sample role first</button>
              </form>
            )}
          </div>
        </div>
        <Illustration kind="launch" className="hidden sm:block w-[180px]" />
      </div>
    </section>
  );
}

/** Who applied each day for the last two weeks, as a row of small bars. Nothing when nobody did. */
function Spark({ days }: { days?: number[] }) {
  if (!days || !days.some(Boolean)) return null;
  const top = Math.max(...days);
  const total = days.reduce((a, b) => a + b, 0);
  const label = `${total} applied in the last ${days.length} days`;
  return (
    <span className="ml-2 inline-flex items-end gap-px h-4" role="img" aria-label={label} title={`${label}, a bar a day, today last`}>
      {days.map((n, i) => (
        <span key={i} className="w-[3px] rounded-[1px]" style={{ height: n ? `${Math.max(18, (n / top) * 100)}%` : "2px", background: n ? "var(--rt-primary)" : "var(--rt-border)" }} />
      ))}
    </span>
  );
}

type Calls = Awaited<ReturnType<typeof recentToolCalls>>;

/** The last changes connected assistants made, so you can check Claude did what it said. */
function Recent({ calls }: { calls: Calls }) {
  return (
    <section aria-labelledby="recent-from-claude">
      <Collapsible
        id="recent"
        title={<h2 id="recent-from-claude" className="h-section">Recent from Claude</h2>}
        aside={
          <span className="text-[12px] text-rt-faint">
            The last changes made through a connected assistant, by anyone on the team.{" "}
            <a className="link" href="/files/activity" download>
              Download all as CSV
            </a>
          </span>
        }
      >
      <ul className="card divide-y divide-rt-border overflow-hidden text-[12.5px]">
        {calls.map((c) => {
          const what = toolsByName.get(c.tool)?.title ?? c.tool;
          const about = c.applicant ? `${c.applicant}${c.job ? `, ${c.job}` : ""}` : c.job;
          const href = c.applicationId ? `/applications/${c.applicationId}` : c.jobId ? `/jobs/${c.jobId}` : null;
          return (
            <li key={c.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5">
              <span className="font-medium">{what}</span>
              {c.count > 1 && <span className="text-rt-muted tabular">{c.count} applicants</span>}
              {about && (href ? <Link className="text-rt-muted hover:underline truncate" href={href}>{about}</Link> : <span className="text-rt-muted truncate">{about}</span>)}
              {!c.ok && <span className="chip" style={{ ["--tone" as string]: "var(--rt-warning)" }}>Didn&apos;t go through</span>}
              <span className="flex-1" />
              <span className="text-rt-faint">
                {c.by} · <When date={c.at} time />
              </span>
            </li>
          );
        })}
      </ul>
      </Collapsible>
    </section>
  );
}

type HiringReport = Awaited<ReturnType<typeof hiringReport>>;

/** The last 90 days across every job: how far people get, where they wait, and where hires come from. */
function Report({ r }: { r: HiringReport }) {
  const top = r.funnel[0].reached || 1;
  const waited = r.medianDaysInStage.filter((s) => s.days !== null);
  return (
    <section>
      <Collapsible
        id="report"
        title={<h2 className="h-section">The last {r.window.days} days</h2>}
        aside={<span className="text-[12px] text-rt-faint">Across every role. Ask Claude for one role or another window.</span>}
      >
      <div className="grid lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-3">
        <div className="card p-5 space-y-2.5">
          <h3 className="text-[13px] font-medium">How far people get</h3>
          <ul className="space-y-2">
            {r.funnel.map((f) => (
              <li key={f.stage} className="grid grid-cols-[84px_1fr_64px] items-center gap-3 text-[12.5px]">
                <span className="text-rt-muted">{STAGE_LABEL[f.stage]}</span>
                <span className="h-2 rounded-full bg-rt-subtle overflow-hidden" aria-hidden="true">
                  <span className="block h-full rounded-full" style={{ width: `${(f.reached / top) * 100}%`, background: STAGE_TONE[f.stage] }} />
                </span>
                <span className="tabular text-right">
                  {f.reached} <span className="text-rt-faint">{f.share}%</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[11.5px] text-rt-faint">Of {r.applied} who applied; {r.rejected} not this time.</p>
        </div>
        <div className="card p-5 space-y-3 text-[13px]">
          <div>
            <h3 className="font-medium">Time to hire</h3>
            <p className="text-rt-muted">
              {r.medianDaysToHire !== null ? `${r.medianDaysToHire} days, median, over ${r.hires} hire${r.hires === 1 ? "" : "s"}` : r.hires ? `${r.hires} hire${r.hires === 1 ? "" : "s"}, not timed yet` : "No hires in this window yet."}
            </p>
          </div>
          <div>
            <h3 className="font-medium">Where people wait</h3>
            <p className="text-rt-muted">
              {waited.length ? waited.map((s) => `${STAGE_LABEL[s.stage]} ${s.days} d`).join(" · ") : "Not enough moves yet to say."}
            </p>
          </div>
          <div>
            <h3 className="font-medium">Where people come from</h3>
            <ul className="text-rt-muted">
              {r.sources.slice(0, 5).map((s) => (
                <li key={s.source} className="flex gap-2">
                  <span className="flex-1 truncate">{s.source}</span>
                  <span className="tabular">
                    {s.applicants} applied{s.hires ? `, ${s.hires} hired` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
      </Collapsible>
    </section>
  );
}

type Brief = Awaited<ReturnType<typeof dailyBrief>>;

/** The few things on the brief worth a row on the home screen, time-bound first. */
function todayItems(b: Brief) {
  const out: { icon: "calendar" | "clock" | "sparkle" | "note" | "mail" | "people" | "check"; tone: string; title: string; sub: string; href: string }[] = [];
  const at = (d: Date | null) => (d ? d.toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }) : "");
  for (const i of b.interviewsNext48h.items)
    out.push({
      icon: "calendar",
      tone: "var(--rt-primary)",
      title: `${i.title} with ${i.candidate}`,
      sub: `${at(i.at)} · ${i.job}${i.openProbes ? ` · ${i.openProbes} question${i.openProbes === 1 ? "" : "s"} to ask` : ""}`,
      href: `/applications/${i.applicationId}`,
    });
  for (const i of b.scorecardsMissing.items.slice(0, 3))
    out.push({ icon: "note", tone: "var(--rt-warning)", title: `Scorecard for ${i.candidate}`, sub: `${i.title} · ${i.job}`, href: `/applications/${i.applicationId}` });
  if (b.proposalsToDecide.count)
    out.push({
      icon: "sparkle",
      tone: "var(--rt-ai)",
      title: `${b.proposalsToDecide.count} proposed tier${b.proposalsToDecide.count === 1 ? "" : "s"} to decide`,
      sub: b.proposalsToDecide.items.slice(0, 3).map((p) => `${p.candidate} (${p.proposedTier})`).join(", "),
      href: "/applications",
    });
  if (b.unsentDrafts.count)
    out.push({
      icon: "mail",
      tone: "var(--rt-muted)",
      title: `${b.unsentDrafts.count} draft${b.unsentDrafts.count === 1 ? "" : "s"} to send`,
      sub: b.unsentDrafts.items.slice(0, 3).map((m) => m.candidate).join(", "),
      href: `/applications/${b.unsentDrafts.items[0].applicationId}`,
    });
  for (const i of b.waitingForApplicantToPickATime.items.slice(0, 2))
    out.push({ icon: "clock", tone: "var(--rt-faint)", title: `${i.candidate} hasn't picked a time yet`, sub: `${i.title} · ${i.slots} times offered`, href: `/applications/${i.applicationId}` });
  for (const r of b.referencesAnswered.items.slice(0, 2))
    out.push({ icon: "check", tone: "var(--rt-success)", title: `${r.referee} answered a reference for ${r.candidate}`, sub: r.job, href: `/applications/${r.applicationId}` });
  return out.slice(0, 7);
}

const STEP_COPY = {
  company: { title: "Name your company", sub: "Every apply page leads with it.", href: "/settings?tab=company", ask: null },
  claude: { title: "Connect Claude", sub: "One click, then run all of this from a conversation. This ticks itself once Claude uses it.", href: "/settings?tab=claude", ask: null },
  role: {
    title: "Post your first role",
    sub: "Four questions and you have a live apply link. Listings for each board are written for you.",
    href: "/start",
    ask: null,
  },
  mailbox: { title: "Connect your mailbox", sub: "So receipts and messages go from your own address.", href: "/settings?tab=mailbox", ask: null },
  team: { title: "Invite a teammate", sub: "A recruiter, a hiring manager or an interviewer, each with their own Claude.", href: "/settings?tab=team", ask: null },
} as const;

/** The first-run checklist: what's left to set up, each step one click from where it's done. */
function Checklist({ steps, connected }: { steps: { key: keyof typeof STEP_COPY; done: boolean }[]; connected: boolean }) {
  const done = steps.filter((s) => s.done).length;
  return (
    <section className="card rise p-5 space-y-3" aria-labelledby="getting-started">
      <div className="flex items-baseline gap-3">
        <h2 id="getting-started" className="h-section">Getting started</h2>
        <span className="text-xs text-rt-faint">
          {done} of {steps.length} done
        </span>
        <div className="flex-1" />
        <form action={dismissChecklistAction.bind(null, true)}>
          <button className="btn btn-quiet text-xs">Hide</button>
        </form>
      </div>
      <ol className="divide-y divide-rt-border">
        {steps.map((s) => {
          const c = STEP_COPY[s.key];
          return (
            <li key={s.key} className="py-2.5 flex flex-wrap items-start gap-3">
              <span aria-hidden className={`mt-0.5 ${s.done ? "text-rt-success" : "text-rt-faint"}`}>
                {s.done ? "●" : "○"}
              </span>
              <span className="flex-1 min-w-[200px]">
                <span className={`block text-[13.5px] font-medium ${s.done ? "line-through text-rt-muted" : ""}`}>
                  {c.title}
                  {s.done && <span className="sr-only"> (done)</span>}
                </span>
                {!s.done && <span className="block text-[12.5px] text-rt-muted">{c.sub}</span>}
                {!s.done && c.ask && (
                  <span className="block mt-2">
                    <AskClaude prompt={c.ask} connected={connected} compact />
                  </span>
                )}
              </span>
              {!s.done && c.href && (
                <Link className="btn text-xs" href={c.href}>
                  {s.key === "claude" ? "Set it up" : s.key === "role" ? "Start" : "Open"}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

type PlanLines = Awaited<ReturnType<typeof hiringPlan>>;
type Waiting = Awaited<ReturnType<typeof listApprovals>>;

const PLAN_STATE: Record<string, string> = {
  PLANNED: "Planned",
  OPEN: "Open",
  FILLED: "Filled",
  WAITING_FOR_APPROVAL: "Waiting for sign-off",
  DECLINED: "Declined",
  DROPPED: "Dropped",
};

/** The add-a-line form, shared by the empty state and the plan section. */
function PlanForm() {
  return (
    <ActionForm action={savePlanLineAction} submit="Add to the plan">
      <input className="field" name="hire" placeholder="The hire, e.g. Second support VA" required aria-label="Hire" />
      <div className="grid grid-cols-2 gap-2">
        <input className="field" name="team" placeholder="Team" aria-label="Team" />
        <input className="field" name="quarter" placeholder="Quarter, e.g. 2027 Q1" aria-label="Quarter" />
      </div>
      <div className="grid grid-cols-[1fr_76px_1fr] gap-2">
        <input className="field" name="budget" inputMode="numeric" placeholder="Budget" aria-label="Budget" />
        <input className="field uppercase" name="currency" defaultValue="USD" maxLength={3} aria-label="Currency" />
        <select className="field" name="period" defaultValue="month" aria-label="Per">
          <option value="hour">per hour</option>
          <option value="month">per month</option>
          <option value="year">per year</option>
        </select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <input className="field" name="headcount" inputMode="numeric" defaultValue="1" aria-label="How many" />
        <input className="field" name="targetStart" type="date" aria-label="Target start" />
      </div>
      <textarea className="field min-h-16" name="notes" placeholder="Why this hire, in a line or two" aria-label="Notes" />
    </ActionForm>
  );
}

function Plan({ lines }: { lines: PlanLines }) {
  return (
    <section className="space-y-3" aria-labelledby="hiring-plan">
      <div className="flex items-center gap-3">
        <h2 id="hiring-plan" className="h-section">Hiring plan</h2>
        <AskClaude prompt="How are we doing against the hiring plan?" compact />
        <div className="flex-1" />
        <details className="relative">
          <summary className="btn btn-quiet text-xs cursor-pointer">Add a hire</summary>
          <div className="card absolute right-0 z-30 mt-2 w-[min(420px,calc(100vw-32px))] p-4 shadow-[var(--rt-shadow-raised)]">
            <PlanForm />
          </div>
        </details>
      </div>
      <ul className="card divide-y divide-rt-border overflow-hidden">
        {lines.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-[13px]">
            <span className="flex-1 min-w-0">
              <span className="block font-medium truncate">{l.title}</span>
              <span className="block text-[12px] text-rt-muted truncate">
                {[l.team, l.quarter, l.budget != null ? `${l.currency} ${l.budget.toLocaleString("en-US")} per ${l.period}` : "", `${l.hired} of ${l.headcount} hired`].filter(Boolean).join(" · ")}
                {l.jobs.length > 0 && (
                  <>
                    {" · "}
                    {l.jobs.map((j, i) => (
                      <span key={j.id}>
                        {i > 0 && ", "}
                        <Link href={`/jobs/${j.id}`} className="underline underline-offset-2">
                          {j.title}
                        </Link>
                      </span>
                    ))}
                  </>
                )}
                {l.approval?.status === "DECLINED" && l.approval.reason ? ` · Declined: ${l.approval.reason}` : ""}
              </span>
            </span>
            <span className="chip">{PLAN_STATE[l.state] ?? l.state}</span>
            {l.state !== "DROPPED" && l.state !== "FILLED" && (
              <form action={setPlanLineStatusAction.bind(null, l.id, "DROPPED")}>
                <button className="btn btn-quiet text-xs">Drop</button>
              </form>
            )}
            {l.state === "DROPPED" && (
              <form action={setPlanLineStatusAction.bind(null, l.id, "PLANNED")}>
                <button className="btn btn-quiet text-xs">Bring back</button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Requests from teammates while approvals are on. Only the owner sees these. */
function Approvals({ rows }: { rows: Waiting }) {
  return (
    <section className="space-y-3" aria-labelledby="approvals">
      <h2 id="approvals" className="h-section">Waiting for your sign-off</h2>
      <ul className="card divide-y divide-rt-border overflow-hidden">
        {rows.map((r) => {
          const a = r.about as Record<string, unknown> | null;
          const what =
            r.kind === "JOB"
              ? `Open ${a?.title ?? "a job"}`
              : r.kind === "OFFER"
                ? `Extend offer v${a?.version ?? ""} to ${a?.applicant ?? "an applicant"} for ${a?.job ?? ""}${a?.pay ? `, ${a.pay}` : ""}`
                : `Add ${a?.title ?? "a hire"} to the plan${a?.budget ? `, ${a.budget}` : ""}`;
          const href = r.kind === "JOB" && a?.jobId ? `/jobs/${a.jobId}` : r.kind === "OFFER" && a?.applicationId ? `/applications/${a.applicationId}` : null;
          return (
            <li key={r.id} className="px-4 py-3 space-y-2 text-[13px]">
              <div>
                <span className="font-medium">{href ? <Link href={href} className="underline underline-offset-2">{what}</Link> : what}</span>
                <span className="block text-[12px] text-rt-muted">
                  Asked by {r.requestedBy || "a teammate"} · <When date={r.requestedAt} />
                </span>
              </div>
              <ActionForm action={decideApprovalAction.bind(null, r.id)} submit="Send">
                <div className="flex flex-wrap gap-2 items-center">
                  <label className="inline-flex items-center gap-1.5">
                    <input type="radio" name="decision" value="approve" defaultChecked /> Approve
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input type="radio" name="decision" value="decline" /> Decline
                  </label>
                  <input className="field flex-1 min-w-40" name="reason" placeholder="A reason, kept with it (optional)" aria-label="Reason" />
                </div>
              </ActionForm>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
