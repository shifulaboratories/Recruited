"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";

type Offer = { message: string; undo: () => Promise<unknown> };

/**
 * A short-lived Undo after a stage move or a tier click. Board and tier mistakes
 * are easy to make and silent otherwise. It lasts six seconds, or until the next
 * change replaces it; Undo puts back what was there through the same actions.
 */
export function useUndo(): [React.ReactNode, (message: string, undo: () => Promise<unknown>) => void] {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const offerUndo = useCallback((message: string, undo: () => Promise<unknown>) => {
    if (timer.current) clearTimeout(timer.current);
    setOffer({ message, undo });
    timer.current = setTimeout(() => setOffer(null), 6000);
  }, []);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const toast = offer ? (
    <div role="status" className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 card px-4 py-2.5 flex items-center gap-3 text-[13px] shadow-lg">
      <span>{offer.message}</span>
      <button
        className="btn btn-quiet text-xs"
        disabled={pending}
        onClick={() =>
          start(async () => {
            if (timer.current) clearTimeout(timer.current);
            await offer.undo();
            setOffer(null);
          })
        }
      >
        Undo
      </button>
    </div>
  ) : null;
  return [toast, offerUndo];
}
