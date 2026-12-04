import { Lockup } from "@/components/brand";

export const metadata = {
  title: "What this form records",
  description: "What a Recruited application form records about how your answers were written, what it doesn't, and what the hiring team sees.",
  robots: { index: false },
};

/**
 * For applicants: what the form records and why, linked from the notice on
 * every apply and screening form. Static, reads nothing, the same on every
 * instance, so it's on the host the applicant is already on rather than on a
 * docs site that might not be reachable. Keep it true to provenance.ts and
 * provenance-field.tsx: if the recorder starts or stops recording something,
 * this page changes in the same commit.
 */
export default function HowFormsWork() {
  return (
    <main className="max-w-[640px] mx-auto px-4 py-10 md:py-16 space-y-8">
      <header className="rise space-y-2">
        <p className="eyebrow">For applicants</p>
        <h1 className="text-[32px] md:text-[40px] font-semibold leading-[1.05]" style={{ letterSpacing: "var(--rt-tracking-display)" }}>
          What this form records
        </h1>
        <p className="text-rt-muted">
          The company you&apos;re applying to uses Recruited to collect applications. This page explains what its forms note about how your answers
          were written, and what they don&apos;t.
        </p>
      </header>

      <section className="space-y-2">
        <h2 className="h-section">What it records</h2>
        <p className="text-rt-muted">For each written answer, the form counts characters by how they got into the box:</p>
        <ul className="list-disc pl-5 text-rt-muted space-y-1 marker:text-rt-faint">
          <li>typed, including spellcheck and autocorrect</li>
          <li>pasted, and how long the longest paste was</li>
          <li>dropped in by dragging</li>
          <li>appearing with no typing or pasting at all, which is what autofill and some browser extensions do</li>
        </ul>
        <p className="text-rt-muted">
          It also notes how long the box was in use, and how often you left the page while you were on that question. Your browser reports all of
          this; the form doesn&apos;t guess it.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="h-section">What it doesn&apos;t record</h2>
        <ul className="list-disc pl-5 text-rt-muted space-y-1 marker:text-rt-faint">
          <li>Your keystrokes, or anything you typed and then deleted. It keeps counts and timings, and the answer you send.</li>
          <li>What you did on other pages or in other apps.</li>
          <li>Your camera or microphone, except while you record a video answer yourself.</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="h-section">A note on writing style</h2>
        <p className="text-rt-muted">
          Separately, the hiring team may see a label such as &ldquo;likely written with AI&rdquo; when an answer has features common in generated
          text. It&apos;s a weak hint and always says &ldquo;likely&rdquo;. It is often wrong for people writing in a second language or using a
          grammar tool, and the team is told so.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="h-section">What the team does with it</h2>
        <p className="text-rt-muted">
          The team sees your answers and how each one arrived. Pasting from your own notes is pasting, and using tools to help you write is your call;
          the record shows how the answer got there, not whether it&apos;s yours. Nothing in Recruited declines anyone automatically. A person
          reads every application.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="h-section">Before and after you send</h2>
        <p className="text-rt-muted">
          Until you press the send button, your answers are saved only in this browser, so a refresh doesn&apos;t lose them. Nothing reaches the
          company before you send. After that, your application goes to that company and no one else. The notice on the form says how long they keep
          it and how to ask for a copy of what they hold about you, or to have it deleted.
        </p>
      </section>

      <footer className="text-xs text-rt-faint flex items-center justify-center gap-2 pt-4">
        <span>Hiring with</span> <Lockup size={12} />
      </footer>
    </main>
  );
}
