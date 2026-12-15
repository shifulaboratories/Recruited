"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { claudeLink } from "@/lib/claude-link";
import { Icon } from "@/components/ui";
import { useFocusReturn } from "@/components/focus-return";

/**
 * Help on every screen, and the 60-second tour.
 *
 * Help is one "?" button in the corner of the app: what the screen you're on is
 * for, what you can do there, and one thing to ask Claude about it. The tour is
 * six stops on Jobs, pointing at the real thing on the page. It starts from
 * /jobs?tour=1 (where the setup wizard sends you) or from Help, never on its
 * own, so a returning person and the screenshot tests never meet it uninvited.
 *
 * Both are display only: nothing is saved, and there is no tool for them.
 */

type Page = { title: string; what: string; can: string[]; ask: string };

const PAGES: { match: RegExp; page: Page }[] = [
  {
    match: /^\/jobs\/[^/]+/,
    page: {
      title: "One role",
      what: "Everyone who applied for this role, by stage, plus its listings and its application form.",
      can: [
        "Drag a card to move someone to the next stage.",
        "Copy a listing written for a board, with your apply link already in it, and paste it there.",
        "Change the form: questions, must-haves, and what each answer is worth.",
      ],
      ask: "Which applicants for this role should I call first, and why?",
    },
  },
  {
    match: /^\/jobs/,
    page: {
      title: "Jobs",
      what: "Your home: every role you're hiring for, what came in this week, and what's waiting on you today.",
      can: [
        "Post a role in two minutes with New role, no Claude needed.",
        "Open a role to see its applicants and copy its listings.",
        "Check Today for interviews, scorecards and tiers to decide.",
      ],
      ask: "What needs me today?",
    },
  },
  {
    match: /^\/applications\/compare/,
    page: {
      title: "Side by side",
      what: "Two or three applicants' answers next to each other, question by question.",
      can: ["Read the same answer from each person in one row.", "Open anyone to decide their tier."],
      ask: "Compare these applicants on the open answer and tell me who wrote the most specific one.",
    },
  },
  {
    match: /^\/applications\/[^/]+/,
    page: {
      title: "One applicant",
      what: "Their story so far: where they found you, how they answered, what was decided, and what's next.",
      can: [
        "Set a tier: A is worth a call this week, B if the A's run out, C is not this time.",
        "See how each answer reached the form: typed, pasted, or likely written by AI. It's what the browser saw, not proof.",
        "Draft a message, book an interview, or leave a note for the team.",
      ],
      ask: "Summarise this applicant in three lines and tell me what to ask them.",
    },
  },
  {
    match: /^\/applications/,
    page: {
      title: "Applicants",
      what: "Everyone who applied, across every role, newest first.",
      can: ["Filter by role, stage or tier, and save the view.", "Select several to move, tier or message them at once.", "Press / to search, and j and k to move down the list."],
      ask: "Who from this week is worth a call?",
    },
  },
  {
    match: /^\/interviews/,
    page: {
      title: "Your interviews",
      what: "The interviews you're on, and the scorecards you still owe.",
      can: ["Open one to see the applicant's answers before you go in.", "Fill in the scorecard straight after, while it's fresh."],
      ask: "Prepare me for my next interview: what to ask and what to listen for.",
    },
  },
  {
    match: /^\/settings/,
    page: {
      title: "Settings",
      what: "Your company, connecting Claude, your mailbox, message templates and your team.",
      can: [
        "Name your company: every apply page leads with it.",
        "Connect Claude in one click, so you can run all of this from a conversation.",
        "Connect your mailbox so messages go from your own address.",
      ],
      ask: "Write a short description of my company for the apply pages.",
    },
  },
];

const TOUR: { at: string; title: string; body: string }[] = [
  { at: "nav-jobs", title: "Jobs is home", body: "Every role you're hiring for, what came in this week, and what's waiting on you today." },
  { at: "stats", title: "Four numbers", body: "Who applied this week, who's worth a call, what's waiting on your decision, and who you're meeting next." },
  { at: "roles", title: "Your roles", body: "Each card shows how many applied and how far they've got. New role posts one in two minutes." },
  { at: "nav-applications", title: "Applicants", body: "Everyone who applied, across roles. A tier means worth a call this week, B if the A's run out, C not this time." },
  { at: "claude", title: "Claude, when you're ready", body: "Connect Claude once, in Settings, and say what you need: “who should I call?”, “write the listing”, “draft the rejections”." },
  { at: "help", title: "Help is always here", body: "This button explains whichever screen you're on, and can run this tour again." },
];

export function Help() {
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const page = PAGES.find((p) => p.match.test(path))?.page;
  const panel = useRef<HTMLDivElement>(null);
  useFocusReturn(open, panel);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);
  if (!page) return null;
  return (
    <div className="fixed right-4 bottom-[calc(var(--rt-tabbar)+16px)] z-40 no-print">
      {open && (
        <div ref={panel} tabIndex={-1} role="dialog" aria-labelledby="help-title" className="card rise outline-none fixed inset-x-3 bottom-[calc(var(--rt-tabbar)+72px)] max-h-[70vh] overflow-y-auto sm:absolute sm:inset-x-auto sm:right-0 sm:bottom-12 sm:w-[340px] sm:max-h-none p-4 space-y-3" style={{ boxShadow: "var(--rt-shadow-raised)" }}>
          <div className="space-y-1">
            <p className="eyebrow">This screen</p>
            <h2 id="help-title" className="h-section">{page.title}</h2>
            <p className="text-[13px] text-rt-muted">{page.what}</p>
          </div>
          <ul className="space-y-1.5 text-[13px]">
            {page.can.map((c) => (
              <li key={c} className="flex gap-2">
                <Icon name="check" size={14} className="text-rt-primary mt-[3px]" />
                <span>{c}</span>
              </li>
            ))}
          </ul>
          <a className="block inset px-3 py-2 text-[12.5px] hover:text-rt-foreground text-rt-muted" href={claudeLink(page.ask)} target="_blank" rel="noreferrer">
            <span className="flex items-center gap-1.5 font-medium text-rt-foreground">
              <Icon name="sparkle" size={13} className="text-rt-ai" /> Ask Claude
            </span>
            &ldquo;{page.ask}&rdquo;
          </a>
          <div className="flex flex-wrap gap-2 pt-1 border-t border-rt-border">
            <button
              type="button"
              className="btn btn-quiet text-xs mt-2"
              onClick={() => {
                setOpen(false);
                router.push("/jobs?tour=1");
              }}
            >
              Take the 60-second tour
            </button>
            <Link href="/how-forms-work" className="btn btn-quiet text-xs mt-2" target="_blank">
              What applicants are told
            </Link>
          </div>
        </div>
      )}
      <button
        type="button"
        data-tour="help"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label="Help with this screen"
        title="Help with this screen"
        className="w-10 h-10 rounded-full grid place-items-center bg-rt-surface text-rt-muted hover:text-rt-foreground font-semibold text-[15px]"
        style={{ boxShadow: "var(--rt-shadow-raised)" }}
      >
        ?
      </button>
    </div>
  );
}

/** The tour: one stop at a time, a ring around the real element and a card beside it. */
/** The stop's element that is on screen: a phone has its own copy of the navigation, in the bottom bar. */
function shownTarget(at: string) {
  return [...document.querySelectorAll(`[data-tour="${at}"]`)].find((el) => el.getClientRects().length > 0) ?? null;
}

export function Tour() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const on = params.get("tour") === "1" && path === "/jobs";
  const [i, setI] = useState(0);
  const [box, setBox] = useState<DOMRect | null>(null);
  // Stops whose element isn't on this screen (a narrow window hides the side panel) are skipped.
  const [stops, setStops] = useState(TOUR);

  const end = useCallback(() => {
    setI(0);
    router.replace("/jobs", { scroll: false });
  }, [router]);

  useEffect(() => {
    if (on) setStops(TOUR.filter((s) => !!shownTarget(s.at)));
  }, [on]);

  useLayoutEffect(() => {
    if (!on || !stops[i]) return;
    const el = shownTarget(stops[i].at);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    const measure = () => setBox(el.getBoundingClientRect());
    measure();
    const t = setTimeout(measure, 350);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [on, i, stops]);

  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      // A modal: Tab goes round the card's buttons rather than into the page behind it.
      if (e.key === "Tab" && card.current) {
        const all = [...card.current.querySelectorAll<HTMLElement>("button")];
        const at = all.indexOf(document.activeElement as HTMLElement);
        if (all.length) {
          e.preventDefault();
          all[(at + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
        }
      }
      if (e.key === "Escape") end();
      if (e.key === "ArrowRight") setI((x) => Math.min(x + 1, stops.length - 1));
      if (e.key === "ArrowLeft") setI((x) => Math.max(x - 1, 0));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [on, end, stops.length]);

  if (!on || !box || !stops[i]) return null;
  const s = stops[i];
  const pad = 6;
  const W = Math.min(320, window.innerWidth - 32);
  const below = box.bottom + 180 < window.innerHeight;
  const left = Math.max(16, Math.min(box.left, window.innerWidth - W - 16));
  const top = below ? box.bottom + 14 : Math.max(16, box.top - 14 - 170);
  const last = i === stops.length - 1;
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body">
      <div
        className="absolute rounded-xl pointer-events-none transition-all duration-300"
        style={{
          left: box.left - pad,
          top: box.top - pad,
          width: box.width + pad * 2,
          height: box.height + pad * 2,
          boxShadow: "0 0 0 2px var(--rt-primary), 0 0 0 9999px oklch(0 0 0 / 0.55)",
        }}
      />
      <div key={i} ref={card} className="card rise absolute p-4 space-y-2" style={{ left, top, width: W, boxShadow: "var(--rt-shadow-raised)" }}>
        <p className="eyebrow">
          {i + 1} of {stops.length}
        </p>
        <h2 id="tour-title" className="h-section">{s.title}</h2>
        <p id="tour-body" className="text-[13px] text-rt-muted">{s.body}</p>
        <div className="flex items-center gap-2 pt-1">
          <button type="button" className="btn btn-quiet text-xs" onClick={end}>
            {last ? "Close" : "Skip"}
          </button>
          <span className="flex-1" />
          {i > 0 && (
            <button type="button" className="btn text-xs" onClick={() => setI(i - 1)}>
              Back
            </button>
          )}
          <button type="button" className="btn btn-primary text-xs" autoFocus onClick={() => (last ? end() : setI(i + 1))}>
            {last ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
