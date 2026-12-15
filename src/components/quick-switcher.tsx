"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { quickFindAction } from "@/server/actions";
import { Icon, type IconName } from "@/components/ui";
import { setTheme, type Theme } from "@/components/theme";

type Item = { key: string; group: string; label: string; hint?: string; icon: IconName; run: () => void };
type Found = Awaited<ReturnType<typeof quickFindAction>>;

const STAGE: Record<string, string> = { NEW: "New", SCREEN: "Screening", INTERVIEW: "Interview", OFFER: "Offer", HIRED: "Hired", REJECTED: "Not this time", DRAFT: "Draft", OPEN: "Open", CLOSED: "Closed" };

/** Opens the switcher from anywhere: a button, or another component. */
export function openQuickSwitcher() {
  window.dispatchEvent(new Event("rt:quick-switcher"));
}

/**
 * Cmd+K (Ctrl+K elsewhere): jump to a job, an applicant, a page or a Settings
 * tab, or start a role or change the theme, without the mouse. One overlay, no
 * page of its own. Places come from what this role can open; jobs and
 * applicants come from the server as you type, scoped to the seat.
 */
export function QuickSwitcher({ places, settings, canCreate }: { places: { href: string; label: string }[]; settings: { key: string; label: string }[]; canCreate: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found>({ jobs: [], applicants: [] });
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const asked = useRef(0);
  const id = useId();

  const show = useCallback(() => {
    back.current = document.activeElement as HTMLElement | null;
    setQ("");
    setFound({ jobs: [], applicants: [] });
    setActive(0);
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    // Focus goes back where it was, as with every dialog here.
    requestAnimationFrame(() => back.current?.focus?.());
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) close();
        else show();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("rt:quick-switcher", show);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("rt:quick-switcher", show);
    };
  }, [open, show, close]);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const text = q.trim();
    const n = ++asked.current;
    if (!text) {
      setFound({ jobs: [], applicants: [] });
      return;
    }
    const t = setTimeout(async () => {
      try {
        const r = await quickFindAction(text);
        // A slower answer to an older query never replaces a newer one.
        if (n === asked.current) setFound(r);
      } catch {
        if (n === asked.current) setFound({ jobs: [], applicants: [] });
      }
    }, 120);
    return () => clearTimeout(t);
  }, [q, open]);

  const go = useCallback(
    (href: string) => {
      setOpen(false);
      router.push(href);
    },
    [router],
  );

  const items = useMemo(() => {
    const theme = (t: Theme, label: string): Item => ({ key: `theme-${t}`, group: "Actions", label, icon: t === "dark" ? "moon" : "sun", run: () => { setTheme(t); close(); } });
    const fixed: Item[] = [
      ...places.map((p): Item => ({ key: p.href, group: "Go to", label: p.label, icon: p.href === "/jobs" ? "jobs" : p.href === "/applications" ? "people" : p.href === "/interviews" ? "calendar" : "gear", run: () => go(p.href) })),
      ...settings.map((t): Item => ({ key: `settings-${t.key}`, group: "Settings", label: `Settings: ${t.label}`, icon: "gear", run: () => go(`/settings?tab=${t.key}`) })),
      ...(canCreate ? [{ key: "new-role", group: "Actions", label: "New role", hint: "Blank or from a starter", icon: "jobs" as IconName, run: () => go("/jobs?new=1") }] : []),
      theme("light", "Theme: light"),
      theme("dark", "Theme: dark"),
      theme("system", "Theme: match the system"),
    ];
    const text = q.trim().toLowerCase();
    const matched = text ? fixed.filter((i) => i.label.toLowerCase().includes(text) || i.group.toLowerCase().startsWith(text)) : fixed;
    const jobs: Item[] = found.jobs.map((j) => ({ key: `job-${j.id}`, group: "Jobs", label: j.title, hint: STAGE[j.status], icon: "jobs", run: () => go(`/jobs/${j.id}`) }));
    const people: Item[] = found.applicants.map((a) => ({
      key: `app-${a.id}`,
      group: "Applicants",
      label: a.name,
      hint: [a.job, STAGE[a.stage], a.tier ? `${a.tier} tier` : ""].filter(Boolean).join(" · "),
      icon: "people",
      run: () => go(`/applications/${a.id}`),
    }));
    return [...people, ...jobs, ...matched];
  }, [places, settings, canCreate, q, found, go, close]);

  const current = Math.min(active, Math.max(items.length - 1, 0));

  if (!open) return null;
  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-3 sm:px-4 pt-[max(12px,env(safe-area-inset-top))] sm:pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && close()} style={{ background: "color-mix(in oklch, var(--rt-foreground) 18%, transparent)" }}>
      <div role="dialog" aria-modal="true" aria-label="Quick switcher" className="card w-full max-w-[560px] overflow-hidden shadow-[var(--rt-shadow-raised)]">
        <div className="flex items-center gap-2.5 px-4 border-b border-rt-border">
          <Icon name="search" size={15} className="text-rt-faint" />
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={items[current] ? `${id}-${items[current].key}` : undefined}
            aria-label="Find a job, an applicant or a page"
            className="flex-1 min-w-0 h-12 bg-transparent outline-none focus-visible:outline-none text-[14px] pointer-coarse:text-[16px] placeholder:text-rt-faint"
            placeholder="Find a job, an applicant or a page"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                close();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((current + 1) % Math.max(items.length, 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((current - 1 + items.length) % Math.max(items.length, 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                items[current]?.run();
              }
            }}
          />
          {/* A key on a keyboard, a button under a finger: there is no Esc on a phone. */}
          <button type="button" onClick={close} aria-label="Close" className="font-mono text-[10.5px] text-rt-faint border border-rt-border rounded px-1.5 py-0.5 pointer-coarse:font-sans pointer-coarse:text-[13px] pointer-coarse:border-0 pointer-coarse:px-2 pointer-coarse:py-2">
            <span className="pointer-coarse:hidden">esc</span>
            <span className="hidden pointer-coarse:inline">Cancel</span>
          </button>
        </div>
        <ul id={`${id}-list`} role="listbox" aria-label="Results" className="max-h-[min(420px,60vh)] overflow-y-auto py-1.5">
          {items.length === 0 && <li className="px-4 py-6 text-center text-[13px] text-rt-muted">Nothing matches &ldquo;{q}&rdquo;.</li>}
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            return (
              <li key={it.key} role="presentation">
                {head && <div className="px-4 pt-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-rt-faint">{head}</div>}
                <div
                  id={`${id}-${it.key}`}
                  role="option"
                  aria-selected={i === current}
                  onMouseMove={() => i !== current && setActive(i)}
                  onClick={() => it.run()}
                  className={`mx-1.5 flex items-center gap-2.5 rounded-lg px-2.5 h-9 pointer-coarse:h-11 cursor-pointer text-[13px] ${i === current ? "bg-rt-subtle text-rt-foreground" : "text-rt-muted"}`}
                >
                  <Icon name={it.icon} size={14} className={i === current ? "text-rt-primary" : "text-rt-faint"} />
                  <span className="truncate shrink-0 max-w-[65%] font-medium text-rt-foreground">{it.label}</span>
                  {it.hint && <span className="truncate min-w-0 text-[12px] text-rt-faint">{it.hint}</span>}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-3 px-4 h-9 border-t border-rt-border text-[11.5px] text-rt-faint pointer-coarse:hidden">
          <span>↑ ↓ to move</span>
          <span>Enter to open</span>
          <span className="ml-auto">⌘K or Ctrl+K anywhere</span>
        </div>
      </div>
    </div>
  );
}

/** The sidebar's way in, for people who don't know the shortcut. */
/** The phone header's version: an icon, since there's no keyboard to show a shortcut for. */
export function QuickSwitcherIcon() {
  return (
    <button type="button" onClick={openQuickSwitcher} className="tap md:hidden text-rt-faint hover:text-rt-foreground" aria-label="Find anything" title="Find">
      <Icon name="search" size={17} />
    </button>
  );
}

export function QuickSwitcherButton() {
  return (
    <button type="button" onClick={openQuickSwitcher} className="hidden md:flex items-center gap-2 h-8 px-2.5 rounded-lg text-[13px] text-rt-muted border border-rt-border hover:text-rt-foreground hover:bg-rt-subtle" aria-label="Find anything (Command K)">
      <Icon name="search" size={13} className="text-rt-faint" />
      <span className="flex-1 text-left">Find</span>
      <kbd className="font-mono text-[10.5px] text-rt-faint">⌘K</kbd>
    </button>
  );
}
