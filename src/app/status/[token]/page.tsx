import Link from "next/link";
import { notFound } from "next/navigation";
import { publicApplicantStatus, publicSurvey } from "@/lib/data/public";
import { SURVEY, SURVEY_INTRO } from "@/lib/demographics";
import { STATUS_COPY, type PublicStatus } from "@/lib/applicant-status";
import { Lockup } from "@/components/brand";
import { PublicGlow, PublicTheme } from "@/components/public-theme";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your application", robots: { index: false } };

const STEPS: PublicStatus[] = ["received", "in_review", "closed"];

/**
 * One applicant's own page, by the personal token in their links. Unlisted,
 * never indexed, and it shows only what they have already been told.
 */
const ERRORS: Record<string, string> = {
  busy: "That was tried too many times in the last hour. Try again later.",
  invalid: "That didn't go through. This link may no longer be valid.",
  server: "Something went wrong on our side. Try again in a moment.",
};

export default async function StatusPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ e?: string; withdrawn?: string; survey?: string }> }) {
  const { token } = await params;
  const query = await searchParams;
  const s = await publicApplicantStatus(token);
  if (!s) notFound();
  const survey = await publicSurvey(token);
  const at = STEPS.indexOf(s.status);
  const copy = s.withdrawnAt
    ? { title: "Withdrawn", text: "You withdrew this application. The team can see that, and nothing more is needed from you. Thank you for your time." }
    : STATUS_COPY[s.status];
  const applied = s.appliedAt.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const waiting = s.forms.length + s.toBook.length;
  return (
    <main className="max-w-[640px] mx-auto px-4 py-10 md:py-16 space-y-6">
      <PublicTheme theme={s?.theme} />
      <PublicGlow />
      <header className="rise space-y-2">
        <p className="eyebrow">
          {s.company ? `${s.company} · ` : ""}
          {s.jobTitle}
        </p>
        <h1 className="text-[32px] md:text-[40px] font-semibold leading-[1.05]" style={{ letterSpacing: "var(--rt-tracking-display)" }}>
          {s.firstName ? `${s.firstName}, your application` : "Your application"}
        </h1>
        <p className="text-rt-muted">Sent {applied}.</p>
      </header>

      <section className="card p-5 md:p-7 space-y-5" style={{ boxShadow: "var(--rt-shadow-raised)" }}>
        <ol className="grid grid-cols-3 gap-2" aria-label="Where your application is">
          {STEPS.map((step, i) => (
            <li key={step} className="space-y-1.5" aria-current={i === at ? "step" : undefined}>
              <span className={`block h-1.5 rounded-full ${i <= at ? "bg-rt-primary" : "bg-rt-border"}`} />
              <span className={`block text-[12.5px] ${i === at ? "font-semibold text-rt-foreground" : "text-rt-faint"}`}>{step === "closed" && s.withdrawnAt ? "Withdrawn" : STATUS_COPY[step].title}</span>
            </li>
          ))}
        </ol>
        <div className="space-y-1">
          <h2 className="h-section">{copy.title}</h2>
          <p className="text-rt-muted">{copy.text}</p>
        </div>
        {s.afterApply && s.status !== "closed" && (
          <div className="space-y-1 border-t border-rt-border pt-4">
            <p className="eyebrow">What happens next</p>
            <p className="text-rt-muted whitespace-pre-wrap">{s.afterApply}</p>
          </div>
        )}
      </section>

      {waiting > 0 && (
        <section className="space-y-2">
          <p className="eyebrow">Waiting on you</p>
          {s.forms.map((f) => (
            <Link key={f.path} href={f.path} className="card p-4 flex items-center gap-3 hover:border-rt-primary transition-colors">
              <span className="flex-1">{f.name}</span>
              <span className="btn btn-primary text-xs">Fill it in</span>
            </Link>
          ))}
          {s.toBook.map((b) => (
            <Link key={b.path} href={b.path} className="card p-4 flex items-center gap-3 hover:border-rt-primary transition-colors">
              <span className="flex-1">{b.title}</span>
              <span className="btn btn-primary text-xs">Pick a time</span>
            </Link>
          ))}
        </section>
      )}

      {query.e && ERRORS[query.e] && (
        <p className="text-[13px] text-rt-destructive text-center" role="alert">
          {ERRORS[query.e]}
        </p>
      )}
      {s.canWithdraw && (
        <details className="text-center text-[13px]">
          <summary className="cursor-pointer text-rt-muted hover:text-rt-foreground">Withdraw my application</summary>
          <form method="post" action={`/api/status/${encodeURIComponent(token)}/withdraw`} className="card p-4 mt-3 space-y-3 text-left">
            <p className="text-rt-muted">
              This tells the team you&apos;re no longer interested in this role, and cancels any interview still to come. It can&apos;t be undone from here; to
              change your mind, reply to the team&apos;s email.
            </p>
            <button className="btn">Yes, withdraw</button>
          </form>
        </details>
      )}

      {survey && (
        <section id="survey" className="card p-5 md:p-6 space-y-3 scroll-mt-6" aria-labelledby="survey-heading">
          <h2 id="survey-heading" className="h-section">
            A voluntary survey
          </h2>
          {survey.answered || query.survey ? (
            <p className="text-rt-muted text-[13.5px]">Thank you. Your answers are counted with everyone else&apos;s, apart from your application.</p>
          ) : (
            <form method="post" action={`/api/status/${encodeURIComponent(token)}/survey`} className="space-y-4">
              <p className="text-rt-muted text-[13px]">{SURVEY_INTRO}</p>
              {SURVEY.map((q) => (
                <fieldset key={q.key} className="space-y-1.5">
                  <legend className="font-medium text-[14px]">{q.label}</legend>
                  {q.options.map((o) => (
                    <label key={o.value} className="flex items-center gap-2 text-[13.5px]">
                      <input type="radio" name={q.key} value={o.value} className="accent-[var(--rt-primary)]" /> {o.label}
                    </label>
                  ))}
                </fieldset>
              ))}
              <button className="btn btn-primary">Send my answers</button>
            </form>
          )}
        </section>
      )}

      <p className="text-xs text-rt-faint text-center">This page is only for you. Anyone with its address can see it, so keep the link to yourself.</p>
      <footer className="text-xs text-rt-faint flex items-center justify-center gap-2">
        <span>Hiring with</span> <Lockup size={12} />
      </footer>
    </main>
  );
}
