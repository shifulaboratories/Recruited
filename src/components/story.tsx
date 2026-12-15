import type { ProvenanceRollup } from "@/lib/data/applications";

/**
 * One applicant's story so far, as five chapters across the top of their
 * page: how they found you, how they answered, what was decided, who met
 * them, and where it ended up. Each chapter is a sentence from what's on
 * record; the one they're in now is lit, the ones ahead are faint. It reads
 * the same facts as the rest of the page and decides nothing.
 */

type Chapter = { title: string; line: string; state: "done" | "now" | "ahead"; tone?: string; href?: string };

export type StoryInput = {
  board: string;
  appliedAt: Date;
  referredBy: string | null;
  provenance: ProvenanceRollup;
  answers: number;
  durationMs: number | null;
  qualified: boolean | null;
  tier: string | null;
  tierIsProposal: boolean;
  stage: string;
  step: string;
  withdrawn: boolean;
  interviews: { scheduledAt: Date | null; status: string; title: string }[];
  offer: { status: string } | null;
};

const TIER_LINE: Record<string, string> = { A: "A: worth a call this week", B: "B: if the A's run out", C: "C: not this time" };
const day = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function story(s: StoryInput): Chapter[] {
  const p = s.provenance;
  const pasted = p.pasted + p.mixed + p.injected;
  const answered =
    s.answers === 0
      ? "No answers on record; added by hand or imported."
      : `${s.answers} answer${s.answers === 1 ? "" : "s"}${s.durationMs ? ` in ${Math.max(1, Math.round(s.durationMs / 60000))} min` : ""}` +
        (p.written ? `: ${p.typed} typed${pasted ? `, ${pasted} pasted` : ""}${p.likelyAi ? `, ${p.likelyAi} likely AI` : ""}.` : ".") +
        (s.qualified === false ? " Missed a must-have." : "");
  const done = ["HIRED", "REJECTED"].includes(s.stage);
  const met = s.interviews.filter((i) => i.status === "DONE").length;
  const next = s.interviews.find((i) => i.status === "SCHEDULED" && i.scheduledAt);
  const interviewed = s.interviews.length > 0;
  const decided = !!s.tier && !s.tierIsProposal;
  const chapters: Chapter[] = [
    { title: "Found you", line: `${s.board}, ${day(s.appliedAt)}${s.referredBy ? `. Referred by ${s.referredBy}` : ""}.`, state: "done" },
    { title: "Answered", line: answered, state: "done", tone: pasted || p.likelyAi ? "var(--rt-pasted)" : undefined, href: "#answers" },
    {
      title: decided ? "Decided" : "To decide",
      line: s.tier ? `${s.tierIsProposal ? "Claude proposes " : ""}${TIER_LINE[s.tier] ?? s.tier}.` : "No tier yet. Read the answers, then pick A, B or C.",
      state: decided ? "done" : "now",
      tone: s.tier === "A" ? "var(--rt-tier-a)" : s.tier === "B" ? "var(--rt-tier-b)" : undefined,
    },
    {
      title: "Met",
      line: next?.scheduledAt
        ? `${next.title}, ${day(next.scheduledAt)}.${met ? ` ${met} done before.` : ""}`
        : interviewed
          ? `${s.interviews.length} interview${s.interviews.length === 1 ? "" : "s"}${met ? `, ${met} done` : ""}.`
          : "No interview yet.",
      state: interviewed ? (next ? "now" : "done") : decided && !done ? "now" : "ahead",
      href: "#interviews",
    },
    {
      title: s.stage === "HIRED" ? "Hired" : s.withdrawn ? "Withdrew" : s.stage === "REJECTED" ? "Closed" : s.offer ? "Offer" : "Where it's going",
      line:
        s.stage === "HIRED"
          ? "Joined the team."
          : s.withdrawn
            ? "They withdrew from their status page."
            : s.stage === "REJECTED"
              ? "Not this time."
              : s.offer
                ? `Offer ${s.offer.status.toLowerCase()}.`
                : `Now at ${s.step}.`,
      state: done || s.offer ? (done ? "done" : "now") : "ahead",
      tone: s.stage === "HIRED" ? "var(--rt-success)" : undefined,
    },
  ];
  // Only one chapter is "now": the first one that is, so the strip has a single lit point.
  const first = chapters.findIndex((c) => c.state === "now");
  return chapters.map((c, i) => (c.state === "now" && i !== first ? { ...c, state: "ahead" } : c));
}

export function Story({ input }: { input: StoryInput }) {
  const chapters = story(input);
  return (
    <section aria-label="Their story so far" tabIndex={0} className="card rise px-5 py-4 sm:overflow-x-auto" style={{ ["--i" as string]: 1 }}>
      {/* On a phone the chapters stack, dot beside words, so nothing is cut off at the edge. */}
      <ol className="grid gap-2.5 sm:grid-cols-5 sm:gap-3 sm:min-w-[640px]">
        {chapters.map((c, i) => {
          const tone = c.tone ?? (c.state === "ahead" ? "var(--rt-border)" : "var(--rt-primary)");
          const Body = (
            <>
              <span className="flex items-center gap-2 pt-[3px] sm:pt-0">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${c.state === "now" ? "live-dot" : ""}`}
                  style={{ ["--tone" as string]: tone, background: c.state === "ahead" ? "transparent" : tone, boxShadow: c.state === "ahead" ? `inset 0 0 0 1.5px ${tone}` : undefined }}
                  aria-hidden="true"
                />
                {i < chapters.length - 1 && (
                  <span className="hidden sm:block flex-1 h-px bg-rt-border relative overflow-hidden" aria-hidden="true">
                    {c.state === "done" && <span className="draw absolute inset-0" style={{ background: tone, ["--i" as string]: i }} />}
                  </span>
                )}
              </span>
              <span className="block min-w-0 sm:mt-2">
                <span className={`block text-[12px] font-medium group-hover:underline ${c.state === "ahead" ? "text-rt-faint" : ""}`}>
                  {c.title}
                  {c.state === "now" && <span className="sr-only"> (now)</span>}
                </span>
                <span className={`block text-[12px] leading-snug ${c.state === "ahead" ? "text-rt-faint" : "text-rt-muted"}`}>{c.line}</span>
              </span>
            </>
          );
          return (
            <li key={c.title} className={`min-w-0 ${c.href ? "" : "flex gap-3 sm:block"}`}>
              {c.href ? (
                <a href={c.href} className="group flex gap-3 sm:block">
                  {Body}
                </a>
              ) : (
                Body
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
