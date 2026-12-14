import { notFound, redirect } from "next/navigation";
import { requireSeat } from "@/lib/auth";
import { reaches } from "@/lib/data/team";
import { getApplication } from "@/lib/data/applications";
import { interviewsAndOffers } from "@/lib/data/interviews";
import { OriginBadge, ProvenanceBar, QualifiedChip, STAGE_LABEL, StageChip, StyleBadge, TierChip } from "@/components/provenance";
import { RECOMMENDATION_LABEL } from "@/lib/scorecards";
import { PrintButton } from "@/components/print-button";
import { boardByKey } from "@/lib/boards";

export const dynamic = "force-dynamic";
export const metadata = { title: "Applicant packet", robots: { index: false } };

const day = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/**
 * One applicant on paper: where they stand, their answers with how each
 * arrived, the panel's scorecards and the notes. For a debrief or a hiring
 * manager who wants it printed; the browser's print dialog saves it as a PDF.
 * Signed in only, and a seat sees what it sees on the applicant's page:
 * the same contact details, answers, scorecards and notes.
 */
export default async function PacketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { seat, userId } = await requireSeat();
  if (seat.panelId) redirect("/interviews");
  if (!(await reaches(seat, { applicationId: id }))) notFound();
  const a = await getApplication(userId, id, { jobIds: seat.jobIds });
  const io = await interviewsAndOffers(userId, id);
  const cards = io.interviews.flatMap((i) => i.scorecards.map((c) => ({ ...c, round: i.round, title: i.title })));
  const source = a.listing ? (boardByKey(a.listing.board)?.name ?? a.listing.board) : a.source || "added by hand";
  return (
    <main className="max-w-[760px] mx-auto px-6 py-10 space-y-6 text-[13.5px]">
      <div className="flex items-center justify-between gap-3 no-print">
        <a href={`/applications/${a.id}`} className="text-[12.5px] text-rt-muted hover:text-rt-foreground">
          Back to {a.candidate.name}
        </a>
        <PrintButton />
      </div>
      <header className="space-y-2">
        <p className="eyebrow">{a.job.title}</p>
        <h1 className="h-page">{a.candidate.name}</h1>
        <p className="text-rt-muted">
          Applied {day(a.appliedAt)} via {source}
          {` · ${[a.candidate.email, a.candidate.phone].filter(Boolean).join(" · ")}`}
        </p>
        {a.candidate.links.length > 0 && <p className="text-rt-muted break-all">{a.candidate.links.join(" · ")}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <StageChip stage={a.stage} />
          {a.step !== STAGE_LABEL[a.stage] && <span className="text-rt-muted">{a.step}</span>}
          <TierChip tier={a.effectiveTier} proposal={a.tierIsProposal} />
          <QualifiedChip qualified={a.qualified} />
        </div>
        {a.tierReason && <p>{a.tierReason}</p>}
      </header>

      <section className="space-y-2">
        <h2 className="font-semibold">How the answers arrived</h2>
        <ProvenanceBar r={a.provenance} />
        <p className="text-[12px] text-rt-faint">What the applicant&apos;s browser saw as they filled in the form. Style marks say &quot;likely&quot; and are never proof.</p>
      </section>

      {a.submissions.map((s) => (
        <section key={s.id} className="space-y-3">
          <h2 className="font-semibold">
            {s.form.name} <span className="font-normal text-rt-faint">· {day(s.submittedAt)}</span>
          </h2>
          {s.answers.map((x) => (
            <div key={x.questionId} className="card p-3 space-y-1.5">
              <p className="text-[12px] text-rt-muted">{x.question}</p>
              <p className="whitespace-pre-wrap break-words">{x.answer || <span className="text-rt-faint">Not answered</span>}</p>
              {x.files.length > 0 && <p className="text-[12px] text-rt-muted">Files: {x.files.map((f) => f.filename).join(", ")}</p>}
              <div className="flex flex-wrap gap-1.5">
                <OriginBadge origin={x.origin} />
                <StyleBadge score={x.style.score} label={x.style.label} />
              </div>
            </div>
          ))}
        </section>
      ))}

      {cards.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-semibold">Scorecards</h2>
          {cards.map((c) => (
            <div key={c.id} className="card p-3 space-y-1">
              <p className="text-[12px] text-rt-muted">
                Round {c.round}
                {c.title ? `, ${c.title}` : ""} · {c.interviewer || "Interviewer"} · {day(c.at)}
              </p>
              <p className="font-medium">{RECOMMENDATION_LABEL[c.recommendation]}</p>
              {c.ratings.length > 0 && <p className="text-[12.5px]">{c.ratings.map((r) => `${r.criterion}: ${r.score}/5`).join(" · ")}</p>}
              {c.summary && <p className="whitespace-pre-wrap">{c.summary}</p>}
            </div>
          ))}
        </section>
      )}

      {a.notes.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">Notes</h2>
          {a.notes.map((n) => (
            <div key={n.id} className="card p-3 space-y-1">
              <p className="text-[12px] text-rt-faint">{day(n.at)}</p>
              <p className="whitespace-pre-wrap">{n.body}</p>
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
