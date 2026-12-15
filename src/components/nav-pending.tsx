"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ApplicantSkeleton, ApplicantsSkeleton, InterviewsSkeleton, JobSkeleton, JobsSkeleton, SettingsSkeleton } from "@/components/skeleton";

/**
 * Between a click on a link inside the app and the next page arriving, shows
 * that page's skeleton in place of the current one, so a slow page reads as
 * loading rather than as a click that did nothing.
 *
 * Why not loading.tsx: in a production build, a loading.tsx above a page stops
 * a server action's revalidatePath from updating that page in place, some of
 * the time (the save lands; the screen keeps the old render until a reload).
 * Tier clicks, stage moves and Settings forms all rely on that refresh, so
 * the skeleton lives here, outside React's Suspense, and never wraps a page.
 *
 * It clears when the navigation commits, which shows as a new pathname or
 * query, or as new children from the layout, and after ten seconds whatever
 * happens, so a failed navigation can't leave the skeleton up. Children alone
 * aren't enough: between two pages under the same segment (J from one
 * applicant to the next) the layout keeps its children element, and the
 * skeleton stayed up for the full ten seconds over a page that had arrived.
 * J and K dispatch "rt:navigate" with their target.
 */
export function NavPending({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = useState<string | null>(null);
  const pathname = usePathname();
  const search = useSearchParams().toString();

  useEffect(() => {
    const start = (href: string) => {
      const url = new URL(href, location.href);
      if (url.origin !== location.origin) return;
      if (url.pathname === location.pathname && url.search === location.search) return;
      if (!skeletonFor(url.pathname)) return;
      setTarget(url.pathname);
    };
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      start(a.href);
    };
    const onNavigate = (e: Event) => start((e as CustomEvent<string>).detail);
    // Capture phase: Next's Link prevents the default in its own handler, which
    // runs first in the bubble phase, so defaultPrevented can't tell us anything.
    document.addEventListener("click", onClick, true);
    window.addEventListener("rt:navigate", onNavigate);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("rt:navigate", onNavigate);
    };
  }, []);

  // A new address or new children mean the navigation committed: the next page is here.
  useEffect(() => setTarget(null), [children, pathname, search]);

  useEffect(() => {
    if (!target) return;
    const t = setTimeout(() => setTarget(null), 10_000);
    return () => clearTimeout(t);
  }, [target]);

  const Skeleton = target ? skeletonFor(target) : null;
  return Skeleton ? <Skeleton /> : <>{children}</>;
}

function skeletonFor(path: string) {
  if (path === "/jobs") return JobsSkeleton;
  if (path.startsWith("/jobs/")) return JobSkeleton;
  if (path === "/applications") return ApplicantsSkeleton;
  if (path.startsWith("/applications/")) return ApplicantSkeleton;
  if (path === "/interviews") return InterviewsSkeleton;
  if (path === "/settings") return SettingsSkeleton;
  return null;
}
