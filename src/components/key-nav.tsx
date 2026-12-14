"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** J and K move to the next and previous applicant, unless you're typing. */
export function KeyNav({ prev, next }: { prev: string | null; next: string | null }) {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const href = e.key === "j" ? next : e.key === "k" ? prev : null;
      if (href) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("rt:navigate", { detail: href }));
        router.push(href);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, router]);
  return null;
}
