import type { InterviewKit } from "@/lib/kits";

/** One round's interview kit: the questions to ask and what to listen for. */
export function KitCard({ kit, open = false }: { kit: InterviewKit; open?: boolean }) {
  if (!kit.questions.length) return null;
  return (
    <details className="inset p-3 text-sm" open={open}>
      <summary className="cursor-pointer text-[12.5px] font-medium text-rt-muted">
        Interview kit{kit.title ? `: ${kit.title}` : ""} · {kit.questions.length} question{kit.questions.length === 1 ? "" : "s"}
      </summary>
      <ol className="mt-2 space-y-2 list-decimal pl-5">
        {kit.questions.map((q, i) => (
          <li key={i}>
            <p>{q.question}</p>
            {q.listenFor && <p className="text-[12.5px] text-rt-muted">Listen for: {q.listenFor}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}
