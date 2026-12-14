"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { Stage, Tier } from "@prisma/client";
import { moveStage, restoreTierAction, setTier, snoozeAction } from "@/server/actions";
import { When } from "@/components/forms";
import { STAGE_TONE, tierTone } from "@/components/provenance";
import { useUndo } from "@/components/undo";
import { useFocusReturn } from "@/components/focus-return";
import type { Step } from "@/lib/steps";

const TIER_LIST: Tier[] = ["A", "B", "C"];

const KEYS: [string, string][] = [
  ["J / K", "Next and previous applicant"],
  ["1  2  3", "Tier A, B or C (again to clear)"],
  ["S", "Change the stage"],
  ["N", "Write a note"],
  ["⌘K", "Find anything"],
  ["?", "This list"],
];

function typing(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

/**
 * What a reviewer does most, in one bar that stays on screen: the tier, which of
 * the job's stages they're on, and jumps to Messages and Interviews. Every change
 * offers an Undo for a few seconds. Keys: 1, 2, 3 for the tier, S for the stage,
 * N for a note, ? for the list (J and K are KeyNav's).
 */
export function DecisionBar({
  applicationId,
  name,
  steps,
  stepId,
  tier,
  tierReason,
  tierBy,
  canMessage,
  snoozedUntil = null,
}: {
  applicationId: string;
  name: string;
  steps: Step[];
  stepId: string;
  tier: Tier | null;
  tierReason: string;
  tierBy: string | null;
  canMessage: boolean;
  snoozedUntil?: string | null;
}) {
  const [pending, start] = useTransition();
  const [toast, offerUndo] = useUndo();
  const current = steps.find((s) => s.id === stepId);
  const stageBox = useRef<HTMLSelectElement>(null);
  const [help, setHelp] = useState(false);
  const helpBox = useRef<HTMLDivElement>(null);
  useFocusReturn(help, helpBox);
  const pickRef = useRef<(t: Tier) => void>(() => {});

  function move(to: Step) {
    if (!current || to.id === current.id) return;
    const from = current;
    start(async () => {
      await moveStage(applicationId, to.stage as Stage, to.id);
      offerUndo(`Moved ${name} to ${to.label}.`, () => moveStage(applicationId, from.stage as Stage, from.id));
    });
  }

  function pick(t: Tier) {
    const was = { tier, reason: tierReason, by: tierBy ?? "" };
    const next = tier === t ? null : t;
    start(async () => {
      await setTier(applicationId, next);
      offerUndo(next ? `Tier ${next}.` : "Tier cleared.", () => restoreTierAction(applicationId, was));
    });
  }

  pickRef.current = pick;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      if (e.key === "Escape") return setHelp(false);
      const tier = ({ "1": "A", "2": "B", "3": "C" } as Record<string, Tier>)[e.key];
      if (tier) {
        e.preventDefault();
        pickRef.current(tier);
      } else if (e.key === "s") {
        e.preventDefault();
        stageBox.current?.focus();
      } else if (e.key === "n") {
        const note = document.getElementById("new-note");
        if (note) {
          e.preventDefault();
          note.scrollIntoView({ block: "center" });
          note.focus();
        }
      } else if (e.key === "?") {
        e.preventDefault();
        setHelp((h) => !h);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div
      className="sticky top-0 z-30 -mx-4 sm:mx-0 px-4 sm:px-3 py-2 bg-rt-background/90 backdrop-blur border-b border-rt-border sm:rounded-xl sm:border flex flex-wrap items-center gap-x-4 gap-y-2"
      aria-busy={pending}
    >
      <div className="flex items-center gap-2">
        <span className="text-[12px] text-rt-muted">Tier</span>
        <div className="seg" role="group" aria-label="Tier">
          {TIER_LIST.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={tier === t}
              title={tier === t ? "Click again to clear" : undefined}
              className="w-8"
              style={tier === t ? { color: tierTone(t) } : undefined}
              onClick={() => pick(t)}
              disabled={pending}
            >
              {t}
            </button>
          ))}
        </div>
      </div>
      <label className="flex items-center gap-2">
        <span className="text-[12px] text-rt-muted">Stage</span>
        <span className="dot" style={{ ["--tone" as string]: current ? STAGE_TONE[current.stage] : undefined }} aria-hidden="true" />
        <select
          ref={stageBox}
          className="field field-sm w-auto"
          aria-label="Move to stage"
          value={stepId}
          disabled={pending}
          onChange={(e) => {
            const to = steps.find((s) => s.id === e.target.value);
            if (to) move(to);
          }}
        >
          {steps.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      {snoozedUntil ? (
        <span className="flex items-center gap-1.5 text-[12px] text-rt-muted">
          Snoozed until <When date={snoozedUntil} />
          <button type="button" className="btn btn-quiet text-xs" disabled={pending} onClick={() => start(() => snoozeAction(applicationId, 0))}>
            Wake
          </button>
        </span>
      ) : (
        <select
          className="field field-sm w-auto text-rt-muted"
          aria-label="Snooze: keep them off Today for a while"
          title="Keep them off Today and the brief until then. Nothing changes otherwise, and nobody is told."
          value=""
          disabled={pending}
          onChange={(e) => {
            const days = Number(e.target.value);
            if (days) start(() => snoozeAction(applicationId, days));
          }}
        >
          <option value="">Snooze…</option>
          <option value="1">Until tomorrow</option>
          <option value="3">For 3 days</option>
          <option value="7">For a week</option>
          <option value="14">For two weeks</option>
        </select>
      )}
      <span className="flex-1" />
      <nav aria-label="Jump to" className="flex items-center gap-1">
        {canMessage && (
          <a href="#messages" className="btn btn-quiet text-xs">
            Message
          </a>
        )}
        <a href="#interviews" className="btn btn-quiet text-xs">
          Schedule
        </a>
        <button type="button" className="btn btn-quiet text-xs font-mono" onClick={() => setHelp((h) => !h)} aria-expanded={help} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
          ?
        </button>
      </nav>
      {help && (
        <div ref={helpBox} tabIndex={-1} role="dialog" aria-label="Keyboard shortcuts" className="card absolute right-2 top-full mt-2 w-72 p-4 shadow-[var(--rt-shadow-raised)] text-[13px] outline-none">
          <dl className="space-y-1.5">
            {KEYS.map(([k, what]) => (
              <div key={k} className="flex items-center gap-3">
                <dt className="w-16 shrink-0 font-mono text-[11.5px] text-rt-muted">{k}</dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-[11.5px] text-rt-faint">Keys do nothing while you&apos;re typing in a box. Esc closes this.</p>
        </div>
      )}
      {toast}
    </div>
  );
}
