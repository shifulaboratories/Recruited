import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireSeat } from "@/lib/auth";
import { isBlind, maskedName } from "@/lib/blind";
import { reaches } from "@/lib/data/team";
import { getApplication } from "@/lib/data/applications";
import { interviewsAndOffers } from "@/lib/data/interviews";
import { OriginBadge, ProvenanceBar, QualifiedChip, StyleBadge, TierChip } from "@/components/provenance";
import { When } from "@/components/forms";
import { Icon } from "@/components/ui";

/**
 * Two or three applicants side by side: where they stand, the panel's view,
 * and their written answers lined up by question. Opened from the bar on
 * Applicants. A view of what get_application already returns, so it has no
 * tool of its own; an assistant compares by reading each.
 */
export default async function ComparePage({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  const ids = Array.from(new Set(((await searchParams).ids ?? "").split(",").map((s) => s.trim()).filter(Boolean))).slice(0, 3);
  const { seat, userId } = await requireSeat();
  const blind = await isBlind();
  if (seat.panelId) redirect("/interviews");
  if (ids.length < 2) redirect("/applications");
  for (const id of ids) if (!(await reaches(seat, { applicationId: id }))) notFound();
  const people = await Promise.all(
    ids.map(async (id) => {
      const a = await getApplication(userId, id, { jobIds: seat.jobIds });
      const io = await interviewsAndOffers(userId, id);
      return { a, panel: io.panel };
    }),
  );

  // Questions in the order they were first asked, matched by the label they were asked under.
  const questions: string[] = [];
  for (const { a } of people) for (const s of a.submissions) for (const x of s.answers) if (!questions.includes(x.question)) questions.push(x.question);
  const answerOf = (a: (typeof people)[number]["a"], q: string) => a.submissions.flatMap((s) => s.answers).find((x) => x.question === q);

  const cols = { gridTemplateColumns: `repeat(${people.length}, minmax(16rem, 1fr))` };
  const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <section className="space-y-2">
      <h2 className="text-[11px] uppercase tracking-wide text-rt-faint">{label}</h2>
      <div className="grid gap-3" style={cols}>
        {children}
      </div>
    </section>
  );

  return (
    <div className="space-y-6">
      <div className="rise flex flex-wrap items-center justify-between gap-3">
        <Link href="/applications" className="inline-flex items-center gap-1 text-[12.5px] text-rt-muted hover:text-rt-foreground">
          <Icon name="chevron" size={13} className="rotate-180" />
          Applicants
        </Link>
        <h1 className="text-lg font-semibold">Side by side</h1>
      </div>
      <div className="overflow-x-auto pb-2">
        <div className="space-y-6 min-w-fit">
          <div className="grid gap-3" style={cols}>
            {people.map(({ a }) => (
              <div key={a.id} className="card p-4 space-y-2">
                <Link href={`/applications/${a.id}`} className="font-semibold hover:underline">
                  {blind ? maskedName(a.id) : a.candidate.name}
                </Link>
                <div className="text-[12.5px] text-rt-muted">
                  {a.job.title} · {a.step} · applied <When date={a.appliedAt} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <TierChip tier={a.effectiveTier} proposal={a.tierIsProposal} />
                  <QualifiedChip qualified={a.qualified} />
                </div>
                {a.tierReason && <p className="text-[12.5px] text-rt-muted">{a.tierReason}</p>}
              </div>
            ))}
          </div>

          <Row label="How the answers arrived">
            {people.map(({ a }) => (
              <div key={a.id} className="card p-3">
                <ProvenanceBar r={a.provenance} />
              </div>
            ))}
          </Row>

          <Row label="Interview panel">
            {people.map(({ a, panel }) => (
              <div key={a.id} className="card p-3 text-[13px]">
                {panel.scorecards ? (
                  <span>
                    {panel.yes} yes, {panel.no} no from {panel.scorecards} scorecard{panel.scorecards === 1 ? "" : "s"}
                    {panel.split ? "; the panel is split" : ""}
                  </span>
                ) : (
                  <span className="text-rt-faint">No scorecards yet</span>
                )}
              </div>
            ))}
          </Row>

          {questions.map((q) => (
            <Row key={q} label={q}>
              {people.map(({ a }) => {
                const x = answerOf(a, q);
                return (
                  <div key={a.id} className="card p-3 space-y-2">
                    {x && x.answer ? (
                      <>
                        <p className="text-[13px] whitespace-pre-wrap break-words">{x.answer}</p>
                        <div className="flex flex-wrap gap-1.5">
                          <OriginBadge origin={x.origin} />
                          <StyleBadge score={x.style.score} label={x.style.label} />
                        </div>
                      </>
                    ) : (
                      <span className="text-[12.5px] text-rt-faint">Not answered</span>
                    )}
                  </div>
                );
              })}
            </Row>
          ))}
        </div>
      </div>
    </div>
  );
}
