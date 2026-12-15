"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui";

/**
 * Two small things for a phone with a weak signal. Installed to the Home
 * Screen, Recruited registers its service worker, whose only fetch rule is to
 * show a plain "You're offline" page when a screen can't load (sw.js). And
 * anywhere, a strip says when the connection drops, because a tier picked
 * offline doesn't save, and it goes away by itself when the connection is back.
 */
export function Offline() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const installed = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone;
    if (installed && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    const sync = () => setOffline(!navigator.onLine);
    sync();
    addEventListener("online", sync);
    addEventListener("offline", sync);
    return () => {
      removeEventListener("online", sync);
      removeEventListener("offline", sync);
    };
  }, []);
  return (
    <div role="status" aria-live="polite" className="contents">
      {offline && (
        <div className="fixed inset-x-3 top-[max(12px,env(safe-area-inset-top))] z-[70] mx-auto max-w-md card px-4 py-2.5 flex items-center gap-2.5 text-[13px] no-print" style={{ boxShadow: "var(--rt-shadow-raised)" }}>
          <Icon name="alert" size={14} className="text-rt-pasted shrink-0" />
          <span>You&rsquo;re offline. Nothing you change here saves until you&rsquo;re back.</span>
        </div>
      )}
    </div>
  );
}
