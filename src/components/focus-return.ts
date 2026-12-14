"use client";

import { useEffect, useRef } from "react";

/**
 * The one rule every popover and dialog here follows: when it opens, focus
 * goes into it; when it closes, focus goes back to whatever had it before,
 * so a keyboard user carries on where they were. Give it the open flag and a
 * ref to the panel (which needs tabIndex={-1} if nothing inside takes focus).
 */
export function useFocusReturn(open: boolean, panel: React.RefObject<HTMLElement | null>) {
  const back = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    back.current = document.activeElement as HTMLElement | null;
    requestAnimationFrame(() => panel.current?.focus());
    return () => {
      const to = back.current;
      requestAnimationFrame(() => {
        if (to && document.contains(to)) to.focus();
      });
    };
  }, [open, panel]);
}
