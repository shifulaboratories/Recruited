"use client";

import { useTransition } from "react";
import type { Stage, Tier } from "@prisma/client";
import { moveStage, restoreTierAction, setTier } from "@/server/actions";
import { STAGE_TONE, tierTone } from "@/components/provenance";
import { useUndo } from "@/components/undo";
import type { Step } from "@/lib/steps";

const TIER_LIST: Tier[] = ["A", "B", "C"];

/**
 * What a reviewer does most, in one bar that stays on screen: the tier, which of
 * the job's stages they're on, and jumps to Messages and Interviews. Every change
 * offers an Undo for a few seconds.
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
}: {
  applicationId: string;
  name: string;
  steps: Step[];
  stepId: string;
  tier: Tier | null;
  tierReason: string;
  tierBy: string | null;
  canMessage: boolean;
}) {
  const [pending, start] = useTransition();
  const [toast, offerUndo] = useUndo();
  const current = steps.find((s) => s.id === stepId);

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
          className="field h-8 py-0 text-[13px] w-auto"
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
      </nav>
      {toast}
    </div>
  );
}
