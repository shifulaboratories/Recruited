import { notFound } from "next/navigation";
import { publicOffer } from "@/lib/data/public";
import { Lockup } from "@/components/brand";
import { PublicGlow, PublicTheme } from "@/components/public-theme";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your offer", robots: { index: false } };

const day = (d: Date) => d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

const MESSAGES: Record<string, string> = {
  busy: "That was tried too many times in the last hour. Try again later.",
  invalid: "That didn't arrive in one piece. Try again.",
  server: "Something went wrong on our side. Try again in a moment.",
  name: "Type your full name to accept.",
  replaced: "This offer was replaced by a newer one. Use the link in the most recent email.",
  closed: "This offer can't be answered here any more. Reply to the team's email.",
};

/**
 * One offer, for the person it was made for. Unlisted and never indexed. They
 * can accept by typing their name, or decline; the team sees which.
 */
export default async function OfferPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ e?: string }> }) {
  const { token } = await params;
  const { e } = await searchParams;
  const o = await publicOffer(token);
  if (!o) notFound();
  const error = e ? (MESSAGES[e] ?? "") : "";
  return (
    <main className="max-w-[640px] mx-auto px-4 py-10 md:py-16 space-y-6">
      <PublicTheme theme={o?.theme} />
      <PublicGlow />
      <header className="rise space-y-2">
        <p className="eyebrow">{o.company || "Your offer"}</p>
        <h1 className="text-[32px] md:text-[40px] font-semibold leading-[1.05]" style={{ letterSpacing: "var(--rt-tracking-display)" }}>
          {o.terms ? o.terms.title || "Your offer" : "Your offer"}
        </h1>
        {o.firstName && <p className="text-rt-muted">For {o.firstName}.</p>}
      </header>

      {o.state === "replaced" && <p className="card p-5 text-rt-muted">This offer was replaced by a newer one. Use the link in the most recent email from the team.</p>}
      {o.state === "not_ready" && <p className="card p-5 text-rt-muted">This offer isn&apos;t ready yet. The team will send it when it is.</p>}
      {o.state === "withdrawn" && <p className="card p-5 text-rt-muted">This offer was withdrawn. If you have questions, reply to the team&apos;s email.</p>}

      {o.terms && o.state !== "withdrawn" && (
        <section className="card p-5 md:p-7 space-y-4" style={{ boxShadow: "var(--rt-shadow-raised)" }}>
          <dl className="grid gap-3 sm:grid-cols-2">
            {o.terms.pay && (
              <div>
                <dt className="eyebrow">Pay</dt>
                <dd className="text-[18px] font-semibold">{o.terms.pay}</dd>
              </div>
            )}
            {o.terms.startDate && (
              <div>
                <dt className="eyebrow">Starts</dt>
                <dd>{day(o.terms.startDate)}</dd>
              </div>
            )}
            {o.terms.hours && (
              <div>
                <dt className="eyebrow">Hours</dt>
                <dd>{o.terms.hours}</dd>
              </div>
            )}
            {o.terms.respondBy && (
              <div>
                <dt className="eyebrow">Please answer by</dt>
                <dd>{day(o.terms.respondBy)}</dd>
              </div>
            )}
          </dl>
          {o.terms.terms && <p className="whitespace-pre-wrap text-rt-muted border-t border-rt-border pt-4">{o.terms.terms}</p>}
        </section>
      )}

      {error && (
        <p className="text-[13px] text-rt-destructive" role="alert">
          {error}
        </p>
      )}

      {o.state === "accepted" && (
        <p className="card p-5">
          Accepted{o.acceptedName ? ` by ${o.acceptedName}` : ""}
          {o.answeredAt ? ` on ${day(o.answeredAt)}` : ""}. The team has your answer and will be in touch about next steps.
        </p>
      )}
      {o.state === "declined" && <p className="card p-5">You declined this offer{o.answeredAt ? ` on ${day(o.answeredAt)}` : ""}. The team has your answer. Thank you for your time.</p>}

      {o.state === "extended" && (
        <section className="grid gap-4 sm:grid-cols-2">
          <form method="post" action={`/api/offer/${encodeURIComponent(token)}`} className="card p-5 space-y-3">
            <input type="hidden" name="answer" value="accept" />
            <label className="block space-y-1">
              <span className="text-rt-muted text-[13px]">Type your full name to accept</span>
              <input className="field" name="name" autoComplete="name" required minLength={2} />
            </label>
            <button className="btn btn-primary">Accept the offer</button>
          </form>
          <form method="post" action={`/api/offer/${encodeURIComponent(token)}`} className="card p-5 space-y-3">
            <input type="hidden" name="answer" value="decline" />
            <p className="text-rt-muted text-[13px]">Not for you? Let the team know. If you want to talk about the terms first, reply to their email instead.</p>
            <button className="btn">Decline</button>
          </form>
        </section>
      )}

      <p className="text-xs text-rt-faint text-center">This page is only for you. Anyone with its address can see it, so keep the link to yourself.</p>
      <footer className="text-xs text-rt-faint flex items-center justify-center gap-2">
        <span>Hiring with</span> <Lockup size={12} />
      </footer>
    </main>
  );
}
