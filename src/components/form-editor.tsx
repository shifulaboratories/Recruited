"use client";

import { useState, useTransition } from "react";
import type { FormQuestion, QuestionType } from "@/lib/forms";
import { saveFormAction, type ActionState } from "@/server/actions";

/** The types a person can add here. Work samples and video answers have more to set; Claude writes those. */
const ADDABLE: { type: QuestionType; label: string }[] = [
  { type: "short_text", label: "Short answer" },
  { type: "long_text", label: "Long answer" },
  { type: "yes_no", label: "Yes or no" },
  { type: "single_choice", label: "Pick one" },
  { type: "multi_choice", label: "Pick any" },
  { type: "number", label: "Number" },
  { type: "url", label: "Link" },
  { type: "file", label: "File (image or PDF)" },
];
const TYPE_LABEL: Record<string, string> = {
  ...Object.fromEntries(ADDABLE.map((a) => [a.type, a.label])),
  email: "Email",
  phone: "Phone",
  task: "Work sample",
  video: "Video answer",
};
const CHOICE: QuestionType[] = ["single_choice", "multi_choice"];

/** A question id from its wording: lowercase words joined by underscores, unique on the form. */
function idFor(label: string, taken: Set<string>) {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40)
      .replace(/_+$/, "") || "question";
  let id = ["name", "email"].includes(base) ? `${base}_2` : base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  return id;
}

/**
 * Edit a form in place: reword, reorder, mark required, add and remove
 * questions. Everything else a question carries (a work sample's brief, a
 * number's must-have range) is kept as it was. Saving replaces the form's
 * questions; old answers keep the wording they were asked under.
 */
export function FormEditor({
  jobId,
  formId,
  initial,
  bank = [],
  onDone,
}: {
  jobId: string;
  formId: string | null;
  initial: FormQuestion[];
  /** Questions asked on other jobs' forms, to add as they are. */
  bank?: FormQuestion[];
  onDone: () => void;
}) {
  const [qs, setQs] = useState<FormQuestion[]>(initial);
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const [state, setState] = useState<ActionState>(undefined);
  const [pending, start] = useTransition();

  const edit = (i: number, patch: Partial<FormQuestion>) => setQs((all) => all.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const move = (i: number, by: number) =>
    setQs((all) => {
      const j = i + by;
      if (j < 0 || j >= all.length) return all;
      const next = [...all];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  function add(type: QuestionType) {
    setFresh((f) => new Set(f).add(qs.length));
    setQs((all) => [
      ...all,
      {
        id: "",
        label: "",
        type,
        required: false,
        help: "",
        options: CHOICE.includes(type) ? ["", ""] : [],
        accept: "image_or_pdf",
        brief: "",
        maxSeconds: 90,
      },
    ]);
  }

  function reuse(q: FormQuestion) {
    // Kept whole, rules and all; a clashing id is made fresh from the wording at save time.
    setQs((all) => [...all, { ...q, id: all.some((x) => x.id === q.id) ? "" : q.id }]);
  }

  function save() {
    // New questions get their id from their wording at save time; existing ids never change.
    const taken = new Set(qs.map((q) => q.id).filter(Boolean));
    const out = qs.map((q) => {
      const options = q.options.map((o) => o.trim()).filter(Boolean);
      const id = q.id || idFor(q.label, taken);
      taken.add(id);
      return { ...q, id, label: q.label.trim(), help: q.help.trim(), options };
    });
    const blank = out.findIndex((q) => !q.label);
    if (blank >= 0) return setState({ error: `Question ${blank + 1} has no wording.` });
    start(async () => {
      const r = await saveFormAction(jobId, formId, out);
      setState(r);
      if (r?.ok) setTimeout(onDone, 900);
    });
  }

  return (
    <div className="space-y-3">
      {qs.length === 0 && <p className="text-[13px] text-rt-faint">No questions. The apply page asks only for a name and email.</p>}
      <ol className="space-y-3">
        {qs.map((q, i) => (
          <li key={i} className="inset p-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] text-rt-faint w-4 text-right tabular">{i + 1}</span>
              <span className="chip chip-mono">{TYPE_LABEL[q.type] ?? q.type}</span>
              <span className="flex-1" />
              <button type="button" className="btn btn-quiet text-xs" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move question ${i + 1} up`}>
                Up
              </button>
              <button type="button" className="btn btn-quiet text-xs" onClick={() => move(i, 1)} disabled={i === qs.length - 1} aria-label={`Move question ${i + 1} down`}>
                Down
              </button>
              <button
                type="button"
                className="btn btn-quiet text-xs"
                onClick={() => setQs((all) => all.filter((_, j) => j !== i))}
                aria-label={`Remove question ${i + 1}`}
              >
                Remove
              </button>
            </div>
            <input
              className="field"
              value={q.label}
              onChange={(e) => edit(i, { label: e.target.value })}
              placeholder="The question, as the applicant reads it"
              aria-label={`Question ${i + 1}`}
              autoFocus={fresh.has(i) && !q.label}
            />
            <input className="field text-[13px]" value={q.help} onChange={(e) => edit(i, { help: e.target.value })} placeholder="A hint under it (optional)" aria-label={`Hint for question ${i + 1}`} />
            {CHOICE.includes(q.type) && (
              <textarea
                className="field text-[13px] min-h-16"
                value={q.options.join("\n")}
                onChange={(e) => edit(i, { options: e.target.value.split("\n") })}
                placeholder="One option per line"
                aria-label={`Options for question ${i + 1}`}
              />
            )}
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-rt-muted">
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={q.required} onChange={(e) => edit(i, { required: e.target.checked })} /> Required
              </label>
              {q.type === "yes_no" && (
                <label className="inline-flex items-center gap-1.5" title="Someone who answers No is marked as missing a must-have. Nobody is declined automatically.">
                  <input
                    type="checkbox"
                    checked={!!q.knockout?.accept?.includes("Yes")}
                    onChange={(e) => edit(i, { knockout: e.target.checked ? { accept: ["Yes"] } : undefined })}
                  />{" "}
                  Must-have: only Yes passes
                </label>
              )}
              {q.knockout && q.type !== "yes_no" && <span>Has a must-have rule, kept as it is.</span>}
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-[12.5px] text-rt-muted inline-flex items-center gap-2">
          Add
          <select
            className="field field-sm w-auto"
            value=""
            onChange={(e) => {
              if (e.target.value) add(e.target.value as QuestionType);
            }}
            aria-label="Add a question"
          >
            <option value="">a question…</option>
            {ADDABLE.map((a) => (
              <option key={a.type} value={a.type}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        {bank.length > 0 && (
          <select
            className="field field-sm w-auto max-w-[280px]"
            value=""
            onChange={(e) => {
              const q = bank[Number(e.target.value)];
              if (e.target.value !== "" && q) reuse(q);
            }}
            aria-label="Add a question you've asked before"
          >
            <option value="">or one you&apos;ve asked before…</option>
            {bank.map((q, i) => (
              <option key={i} value={i} disabled={qs.some((x) => x.label.trim().toLowerCase() === q.label.trim().toLowerCase())}>
                {q.label.length > 70 ? `${q.label.slice(0, 67)}…` : q.label}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="flex items-center gap-3 pt-1">
        <button type="button" className="btn btn-primary" onClick={save} disabled={pending}>
          {pending ? "Saving…" : "Save the form"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onDone} disabled={pending}>
          Cancel
        </button>
        {state?.error && <span className="text-rt-destructive text-[13px]">{state.error}</span>}
        {state?.ok && <span className="text-rt-muted text-[13px]">{state.ok}</span>}
      </div>
      <p className="text-[11.5px] text-rt-faint">Answers already in keep the wording they were asked under. Work samples and video answers are written through Claude.</p>
    </div>
  );
}

/** A form's questions with an Edit button that swaps in the editor. */
export function EditableForm({
  jobId,
  formId,
  questions,
  canEdit,
  bank,
  children,
}: {
  jobId: string;
  formId: string | null;
  questions: FormQuestion[];
  canEdit: boolean;
  bank?: FormQuestion[];
  children: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  if (editing) return <FormEditor jobId={jobId} formId={formId} initial={questions} bank={bank} onDone={() => setEditing(false)} />;
  return (
    <div className="space-y-3">
      {children}
      {canEdit && (
        <button type="button" className="btn text-xs" onClick={() => setEditing(true)}>
          {formId ? "Edit questions" : "Write the application form"}
        </button>
      )}
    </div>
  );
}
