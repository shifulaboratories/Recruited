"use client";

import { useEffect, useRef } from "react";

/**
 * A section that folds to its heading and stays folded in this browser, for
 * the parts of Jobs a set-up workspace reads less often (the report, Recent
 * from Claude, Today). A display preference, so it lives in localStorage and
 * has no tool. Open by default, so nobody misses anything the first time.
 */
export function Collapsible({ id, title, aside, children }: { id: string; title: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const key = `rt-folded-${id}`;
  useEffect(() => {
    try {
      if (localStorage.getItem(key) === "1" && ref.current) ref.current.open = false;
    } catch {}
  }, [key]);
  return (
    <details
      ref={ref}
      open
      className="group/fold space-y-3"
      onToggle={(e) => {
        try {
          if ((e.currentTarget as HTMLDetailsElement).open) localStorage.removeItem(key);
          else localStorage.setItem(key, "1");
        } catch {}
      }}
    >
      <summary className="flex flex-wrap items-baseline gap-x-3 cursor-pointer w-fit list-none [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden="true" className="text-rt-faint transition-transform group-open/fold:rotate-90">
            <path d="m9 18 6-6-6-6" />
          </svg>
          {title}
        </span>
      </summary>
      {/* Beside the summary, not in it: a link inside the toggle would be a control inside a control. */}
      {aside && <div className="-mt-2">{aside}</div>}
      {children}
    </details>
  );
}
