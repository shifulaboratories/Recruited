"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { launchRoleAction, type LaunchResult } from "@/server/actions";
import { CopyButton } from "@/components/forms";
import { Icon } from "@/components/ui";

/**
 * The setup wizard: four short questions and a live apply link at the end, with
 * no Claude needed. Everything is held here until the last step, which makes the
 * role in one call (launchRole), so going back never leaves half a role behind.
 *
 * Nothing is filled in that only the team knows: pay and hours are asked, and
 * left out of the listing when they're left blank.
 */

export type WizardStarter = { key: string; name: string; blurb: string; title: string; employmentType: string; workplace: string; boards: string[] };
export type WizardBoard = { key: string; name: string; audience: string };

const STEPS = ["Your company", "Who you need", "The details", "Where to post"] as const;

export function StartWizard({ starters, boards, company }: { starters: WizardStarter[]; boards: WizardBoard[]; company: string }) {
  const [step, setStep] = useState(0);
  const [companyName, setCompany] = useState(company);
  const [starter, setStarter] = useState<WizardStarter | null>(null);
  const [title, setTitle] = useState("");
  const [d, setD] = useState({ workplace: "remote", location: "", employmentType: "full_time", salaryMin: "", salaryMax: "", salaryCurrency: "USD", salaryPeriod: "month", hours: "" });
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [done, setDone] = useState<LaunchResult | null>(null);
  const [pending, start] = useTransition();

  const pick = (s: WizardStarter) => {
    setStarter(s);
    setTitle(s.title);
    setD((x) => ({ ...x, workplace: s.workplace, employmentType: s.employmentType }));
    setPicked(s.boards);
  };
  const can = [companyName.trim().length > 0, !!starter && title.trim().length > 0, true, true][step];
  const next = () => {
    setError("");
    if (step < STEPS.length - 1) setStep(step + 1);
    else launch();
  };
  const launch = () => {
    const f = new FormData();
    f.set("companyName", companyName);
    f.set("starter", starter!.key);
    f.set("title", title);
    for (const [k, v] of Object.entries(d)) f.set(k, v);
    for (const b of picked) f.append("boards", b);
    start(async () => {
      const r = await launchRoleAction(f);
      if (r.error) setError(r.error);
      else setDone(r);
    });
  };

  if (done?.applyUrl) return <Live result={done} />;

  return (
    <div className="space-y-6">
      <ol className="flex gap-1.5" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} className="flex-1 space-y-1.5" aria-current={i === step ? "step" : undefined}>
            <span className="block h-1 rounded-full bg-rt-subtle overflow-hidden">
              <span className="block h-full rounded-full bg-rt-primary transition-[width] duration-500" style={{ width: i < step ? "100%" : i === step ? "50%" : "0%" }} />
            </span>
            <span className={`hidden sm:block text-[11.5px] ${i === step ? "text-rt-foreground font-medium" : "text-rt-faint"}`}>{s}</span>
          </li>
        ))}
      </ol>

      <form
        key={step}
        className="card p-6 sm:p-7 space-y-5 rise"
        style={{ boxShadow: "var(--rt-shadow-raised)" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (can && !pending) next();
        }}
      >
        {step === 0 && (
          <>
            <Head n={1} title="What's your company called?" sub="Every apply page leads with it. You can add a description and a website later in Settings." />
            <input className="field text-[15px]" value={companyName} onChange={(e) => setCompany(e.target.value)} placeholder="Acme Studio" autoComplete="organization" autoFocus aria-label="Company name" />
          </>
        )}

        {step === 1 && (
          <>
            <Head n={2} title="Who do you need?" sub="Pick the closest. It writes the job description, a short application form and a draft listing for each board. You can change every word." />
            <div className="grid sm:grid-cols-2 gap-2" role="radiogroup" aria-label="Kind of role">
              {starters.map((s) => (
                <button
                  type="button"
                  key={s.key}
                  role="radio"
                  aria-checked={starter?.key === s.key}
                  onClick={() => pick(s)}
                  className={`text-left rounded-[10px] p-3.5 transition-shadow ${starter?.key === s.key ? "shadow-[0_0_0_2px_var(--rt-primary)] bg-rt-primary-tint/40" : "shadow-[0_0_0_1px_var(--rt-border)] hover:shadow-[0_0_0_1px_var(--rt-muted)]"}`}
                >
                  <span className="block font-medium text-[13.5px]">{s.name}</span>
                  <span className="block text-[12.5px] text-rt-muted">{s.blurb}</span>
                </button>
              ))}
            </div>
            {starter && (
              <label className="block space-y-1 rise">
                <span className="text-rt-muted text-[13px]">Job title, as applicants will see it</span>
                <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
            )}
          </>
        )}

        {step === 2 && (
          <>
            <Head n={3} title="The details" sub="Listings with pay get more and better applicants. If something isn't settled, leave it blank: nothing is made up for you, and it stays off the page." />
            <div className="grid grid-cols-2 gap-2">
              <select className="field" value={d.workplace} onChange={(e) => setD({ ...d, workplace: e.target.value })} aria-label="Where">
                <option value="remote">Remote</option>
                <option value="hybrid">Hybrid</option>
                <option value="onsite">On site</option>
              </select>
              <select className="field" value={d.employmentType} onChange={(e) => setD({ ...d, employmentType: e.target.value })} aria-label="Type">
                <option value="full_time">Full time</option>
                <option value="part_time">Part time</option>
                <option value="contract">Contract</option>
                <option value="internship">Internship</option>
                <option value="temporary">Temporary</option>
              </select>
            </div>
            <input className="field" value={d.location} onChange={(e) => setD({ ...d, location: e.target.value })} placeholder="Where, e.g. Philippines, or anywhere in Latin America" aria-label="Location" />
            <fieldset className="space-y-1.5">
              <legend className="text-[13px] text-rt-muted mb-1">Pay</legend>
              <div className="grid grid-cols-[1fr_1fr_76px_110px] gap-2">
                <input className="field" inputMode="decimal" value={d.salaryMin} onChange={(e) => setD({ ...d, salaryMin: e.target.value })} placeholder="From" aria-label="Pay from" />
                <input className="field" inputMode="decimal" value={d.salaryMax} onChange={(e) => setD({ ...d, salaryMax: e.target.value })} placeholder="To" aria-label="Pay to" />
                <input className="field uppercase" maxLength={3} value={d.salaryCurrency} onChange={(e) => setD({ ...d, salaryCurrency: e.target.value })} aria-label="Currency" />
                <select className="field" value={d.salaryPeriod} onChange={(e) => setD({ ...d, salaryPeriod: e.target.value })} aria-label="Per">
                  <option value="hour">an hour</option>
                  <option value="month">a month</option>
                  <option value="year">a year</option>
                </select>
              </div>
            </fieldset>
            <label className="block space-y-1">
              <span className="text-[13px] text-rt-muted">Hours</span>
              <input className="field" value={d.hours} onChange={(e) => setD({ ...d, hours: e.target.value })} placeholder="e.g. 40 a week, 9 to 6 Manila time" />
            </label>
          </>
        )}

        {step === 3 && (
          <>
            <Head n={4} title="Where will you post it?" sub="Your own apply page goes live now. For each board you pick, you get a listing written to its rules to paste there, with your apply link in it." />
            <div className="space-y-1.5">
              <div className="flex items-start gap-3 rounded-[10px] p-3 inset">
                <Icon name="check" size={16} className="text-rt-success mt-0.5" />
                <span>
                  <span className="block font-medium text-[13.5px]">Your careers page</span>
                  <span className="block text-[12.5px] text-rt-muted">Always on. This is the link you get at the end.</span>
                </span>
              </div>
              {boards.map((b) => (
                <label key={b.key} className="flex items-start gap-3 rounded-[10px] p-3 cursor-pointer hover:bg-rt-subtle">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={picked.includes(b.key)}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, b.key] : picked.filter((x) => x !== b.key))}
                  />
                  <span>
                    <span className="block font-medium text-[13.5px]">{b.name}</span>
                    <span className="block text-[12.5px] text-rt-muted">{b.audience}</span>
                  </span>
                </label>
              ))}
            </div>
          </>
        )}

        {error && <p className="text-rt-destructive text-[13px]">{error}</p>}
        <div className="flex items-center gap-2 pt-1">
          {step > 0 && (
            <button type="button" className="btn btn-quiet" onClick={() => setStep(step - 1)}>
              Back
            </button>
          )}
          <span className="flex-1" />
          <button className="btn btn-primary" disabled={!can || pending}>
            {pending ? "Making it live…" : step === STEPS.length - 1 ? "Go live" : "Next"}
            {!pending && <Icon name="right" size={14} />}
          </button>
        </div>
      </form>
      <p className="text-center text-[12.5px] text-rt-faint">
        <Link href="/jobs?tour=1" className="hover:text-rt-foreground">
          Skip for now and look around
        </Link>
      </p>
    </div>
  );
}

function Head({ n, title, sub }: { n: number; title: string; sub: string }) {
  return (
    <div className="space-y-1">
      <p className="eyebrow">Step {n} of 4</p>
      <h1 className="h-page text-[22px]">{title}</h1>
      <p className="text-rt-muted text-[13px]">{sub}</p>
    </div>
  );
}

/** The end: the link that's live now, and what to do with it. */
function Live({ result }: { result: LaunchResult }) {
  return (
    <div className="space-y-5">
      <div className="card p-7 space-y-5 rise relative overflow-hidden" style={{ boxShadow: "var(--rt-shadow-raised)" }}>
        <div className="glow" aria-hidden="true" />
        <div className="relative space-y-1">
          <p className="eyebrow flex items-center gap-1.5">
            <span className="dot live-dot" style={{ ["--tone" as string]: "var(--rt-success)" }} />
            Live now
          </p>
          <h1 className="h-page text-[24px]">{result.job!.title} is taking applications.</h1>
          <p className="text-rt-muted text-[13px]">Share this link anywhere: a post, a message, your website. Everyone who applies through it lands in Recruited.</p>
        </div>
        <div className="relative flex flex-wrap items-center gap-2">
          <code className="text-[13px] inset px-3 py-2.5 break-all flex-1 min-w-[220px]">{result.applyUrl}</code>
          <CopyButton text={result.applyUrl!} label="Copy link" />
          <a className="btn text-xs" href={result.applyUrl} target="_blank" rel="noreferrer">
            Open it
          </a>
        </div>
      </div>

      {result.listings!.length > 0 && (
        <section className="card p-5 space-y-3 rise" style={{ ["--i" as string]: 2 }}>
          <h2 className="h-section">Next, post it on the boards</h2>
          <p className="text-[13px] text-rt-muted">
            Each listing is written for its board with your link in it. Open the role, copy a listing, then paste it on the board&apos;s post-a-job page. Recruited doesn&apos;t post for you, so nothing goes out until you do.
          </p>
          <ul className="divide-y divide-rt-border">
            {result.listings!.map((l) => (
              <li key={l.id} className="flex items-center gap-3 py-2.5">
                <span className="flex-1 font-medium text-[13.5px]">{l.name}</span>
                {l.postUrl && (
                  <a className="btn btn-quiet text-xs" href={l.postUrl} target="_blank" rel="noreferrer">
                    Post a job there
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap gap-2 justify-center rise" style={{ ["--i" as string]: 4 }}>
        <Link href={`/jobs/${result.job!.id}`} className="btn btn-primary">
          Open the role
        </Link>
        <Link href="/jobs?tour=1" className="btn">
          Take the tour of Jobs
        </Link>
      </div>
    </div>
  );
}
