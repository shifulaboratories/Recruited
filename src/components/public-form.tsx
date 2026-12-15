"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";
import type { FormQuestion } from "@/lib/forms";
import { FILE_TYPES, WRITTEN_TYPES } from "@/lib/question-types";
import { EMPTY_TELEMETRY, type FieldTelemetry } from "@/lib/provenance";
import { acceptAttr, acceptLabel, MAX_FILE_BYTES, MAX_VIDEO_BYTES } from "@/lib/files";
import { toHtml } from "@/lib/markdown";
import dynamic from "next/dynamic";
import { applyStrings, localError, type ApplyStrings, type Lang } from "@/lib/apply-i18n";

// The camera recorder loads only on a form that asks for a video answer.
const VideoAnswer = dynamic(() => import("@/components/video-answer").then((m) => m.VideoAnswer));

/**
 * The public form, with the provenance recorder built in.
 *
 * For each written field it counts characters by how they arrived, read from
 * the browser's own `beforeinput` input types: insertText is typed,
 * insertFromPaste is pasted, insertFromDrop is dropped, insertReplacementText
 * is autocorrect, and growth with no input event before it is injected
 * (autofill, an extension, a script). It also notes time away from the page,
 * because a paste right after coming back is worth knowing about.
 *
 * It records counts and timings only. It never records what was typed or
 * pasted beyond the final answer, never reads the clipboard outside a paste
 * into the field, and nothing leaves the page until the person presses send.
 * The form says so above the questions.
 */

type Pending = { type: string; len: number } | null;

type Recorder = {
  t: Record<string, FieldTelemetry>;
  prevLen: Record<string, number>;
  pending: Record<string, Pending>;
  focusAt: Record<string, number>;
  lastTyped: Record<string, number>;
  active: string | null;
  awayAt: number | null;
  returnedAt: number;
};

function useRecorder() {
  const rec = useRef<Recorder>({ t: {}, prevLen: {}, pending: {}, focusAt: {}, lastTyped: {}, active: null, awayAt: null, returnedAt: 0 });

  useEffect(() => {
    const r = rec.current;
    const leave = () => {
      if (r.awayAt === null) r.awayAt = Date.now();
    };
    const back = () => {
      if (r.awayAt === null) return;
      const away = Date.now() - r.awayAt;
      r.awayAt = null;
      if (away < 1000) return;
      r.returnedAt = Date.now();
      if (r.active) {
        r.t[r.active].awayCount++;
        r.t[r.active].awayMs += away;
      }
    };
    const vis = () => (document.hidden ? leave() : back());
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("blur", leave);
    window.addEventListener("focus", back);
    return () => {
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", back);
    };
  }, []);

  /** A ref callback for one written field. */
  function bind(id: string) {
    return (el: HTMLInputElement | HTMLTextAreaElement | null) => {
      if (!el || el.dataset.recording) return;
      el.dataset.recording = "1";
      const r = rec.current;
      r.t[id] = { ...EMPTY_TELEMETRY };
      r.prevLen[id] = el.value.length;
      el.addEventListener("focus", () => {
        r.active = id;
        r.focusAt[id] = Date.now();
      });
      el.addEventListener("blur", () => {
        if (r.focusAt[id]) r.t[id].focusMs += Date.now() - r.focusAt[id];
        r.focusAt[id] = 0;
      });
      el.addEventListener("paste", (e) => {
        const text = (e as ClipboardEvent).clipboardData?.getData("text") ?? "";
        r.pending[id] = { type: "insertFromPaste", len: text.length };
      });
      el.addEventListener("beforeinput", (e) => {
        const ie = e as InputEvent;
        const prior = r.pending[id];
        // A paste event already measured the clipboard; keep that length.
        if (prior?.type === "insertFromPaste" && ie.inputType.startsWith("insertFromPaste")) return;
        r.pending[id] = { type: ie.inputType, len: ie.data?.length ?? ie.dataTransfer?.getData("text")?.length ?? -1 };
      });
      el.addEventListener("input", () => {
        const t = r.t[id];
        const now = Date.now();
        const len = el.value.length;
        const delta = len - (r.prevLen[id] ?? 0);
        r.prevLen[id] = len;
        const p = r.pending[id];
        r.pending[id] = null;
        if (!p) {
          // No input event announced this change: something set the value.
          if (delta > 0) t.injectedChars += delta;
          else t.deletedChars += -delta;
          return;
        }
        const inserted = p.len >= 0 ? p.len : Math.max(delta, 0);
        const removed = Math.max(inserted - delta, 0);
        t.deletedChars += removed;
        if (p.type === "insertText" || p.type === "insertCompositionText" || p.type === "insertLineBreak" || p.type === "insertParagraph") {
          const n = p.type.startsWith("insertLine") || p.type === "insertParagraph" ? 1 : inserted;
          t.typedChars += n;
          t.keystrokes++;
          const gap = now - (r.lastTyped[id] ?? 0);
          if (gap < 2000) t.typingMs += gap;
          r.lastTyped[id] = now;
        } else if (p.type.startsWith("insertFromPaste")) {
          t.pastes++;
          t.pastedChars += inserted;
          t.longestPaste = Math.max(t.longestPaste, inserted);
          if (now - r.returnedAt < 3000) t.pasteAfterAway++;
        } else if (p.type === "insertFromDrop") {
          t.droppedChars += inserted;
        } else if (p.type === "insertReplacementText" || p.type === "insertFromYank") {
          t.autocorrectChars += inserted;
        } else if (p.type.startsWith("delete") || p.type.startsWith("history")) {
          // Undo and redo restore earlier text. Rare; count any growth as typed, which errs toward the applicant.
          if (delta > 0) t.typedChars += delta;
        } else if (delta > 0) {
          t.injectedChars += delta;
        }
      });
    };
  }

  /** Close the books: anything in the field the events don't explain was set from outside. */
  function snapshot(values: Record<string, string>) {
    const r = rec.current;
    const out: Record<string, FieldTelemetry> = {};
    for (const [id, t] of Object.entries(r.t)) {
      const finalLen = (values[id] ?? "").length;
      const explained = t.typedChars + t.pastedChars + t.droppedChars + t.autocorrectChars + t.injectedChars - t.deletedChars;
      if (finalLen > explained) t.injectedChars += finalLen - explained;
      if (r.focusAt[id]) t.focusMs += Date.now() - r.focusAt[id];
      out[id] = { ...t };
    }
    return out;
  }

  /** The recorder's counts as they stand, to keep with a draft on this device. */
  function peek() {
    return JSON.parse(JSON.stringify(rec.current.t)) as Record<string, FieldTelemetry>;
  }

  /**
   * Put back a field from a draft saved on this device, with the counts it was
   * saved with, so text restored after a refresh keeps how it was written
   * instead of counting as set from outside.
   */
  function restore(id: string, el: HTMLInputElement | HTMLTextAreaElement, value: string, t: FieldTelemetry | undefined) {
    const r = rec.current;
    el.value = value;
    r.prevLen[id] = value.length;
    if (t) r.t[id] = { ...EMPTY_TELEMETRY, ...t };
  }

  return { bind, snapshot, peek, restore };
}

/**
 * A draft of the form kept in this browser until it's sent, so a refresh or a
 * dropped mobile connection doesn't lose a ten-minute application. It holds
 * the answers and the recorder's counts, never files or videos, and it never
 * leaves the device: the server sees nothing until Send. Wrapped in try, since
 * storage can be full, blocked or private.
 */
type Draft = { v: 1; values: Record<string, string[]>; telemetry: Record<string, FieldTelemetry>; savedAt: number };
const DRAFT_DAYS = 14;
function draftKey(endpoint: string) {
  return `recruited:draft:${endpoint}`;
}
function readDraft(endpoint: string): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(endpoint)) ?? "null") as Draft | null;
    if (!d || d.v !== 1 || Date.now() - d.savedAt > DRAFT_DAYS * 86400_000) return null;
    return d;
  } catch {
    return null;
  }
}
function writeDraft(endpoint: string, d: Draft) {
  try {
    localStorage.setItem(draftKey(endpoint), JSON.stringify(d));
    return true;
  } catch {
    return false;
  }
}
function clearDraft(endpoint: string) {
  try {
    localStorage.removeItem(draftKey(endpoint));
  } catch {}
}

function wordCount(s: string) {
  return s.trim() ? s.trim().split(/\s+/).length : 0;
}


/**
 * Drop-off counts for this page view: "open" once, "start" at the first
 * input, "q:<id>" the first time each question gets focus. Sent with
 * sendBeacon when the page is hidden or left, so nothing waits on it.
 * Anonymous: the post carries the page's slug and the event names, nothing else.
 */
function useFunnel(funnel: { kind: "apply" | "screen"; target: string } | undefined) {
  const seen = useRef(new Set<string>());
  const queue = useRef<string[]>([]);
  useEffect(() => {
    if (!funnel) return;
    const flush = () => {
      if (!queue.current.length || typeof navigator.sendBeacon !== "function") return;
      const body = JSON.stringify({ kind: funnel.kind, target: funnel.target, events: queue.current });
      queue.current = [];
      navigator.sendBeacon("/api/funnel", new Blob([body], { type: "text/plain" }));
    };
    const hidden = () => document.visibilityState === "hidden" && flush();
    if (!seen.current.has("open")) {
      seen.current.add("open");
      queue.current.push("open");
    }
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [funnel?.kind, funnel?.target]); // eslint-disable-line react-hooks/exhaustive-deps
  return (event: string) => {
    if (!funnel || seen.current.has(event)) return;
    seen.current.add(event);
    queue.current.push(event);
  };
}

export function PublicForm({
  questions,
  endpoint,
  askIdentity,
  submitLabel,
  doneTitle,
  doneText,
  nextSteps,
  company,
  turnstileSiteKey,
  privacyNotice,
  lang = "en",
  funnel,
  askPoolConsent = false,
}: {
  questions: FormQuestion[];
  endpoint: string;
  askIdentity: boolean;
  submitLabel?: string;
  doneTitle?: string;
  doneText: string;
  /** What happens next, one step per line. Empty uses a default. */
  nextSteps?: string;
  company?: string;
  /** Set when the owner turned on Cloudflare Turnstile; the widget then sits above the send button. */
  turnstileSiteKey?: string | null;
  /** Who gets the application, how long it's kept and where to write. Shown on the apply form. */
  privacyNotice?: string;
  /** The language of the page's own wording. Questions are shown as written. */
  lang?: Lang;
  /** Where to count drop-off: the apply page's listing slug or the screening form's slug. Anonymous counts only. */
  funnel?: { kind: "apply" | "screen"; target: string };
  /** The apply form's talent-pool box: may the company consider them for later roles. Unticked by default. */
  askPoolConsent?: boolean;
}) {
  const t = applyStrings(lang);
  const { bind, snapshot, peek, restore } = useRecorder();
  const track = useFunnel(funnel);
  const startedAt = useRef(Date.now());
  // One id for every try of this send, so a double tap or a retry after a lost
  // response finds the first post on the server instead of failing.
  const requestId = useRef("");
  const inFlight = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [survey, setSurvey] = useState<string | null>(null);
  const [words, setWords] = useState<Record<string, number>>({});
  const [videos, setVideos] = useState<Record<string, File | null>>({});
  const [filled, setFilled] = useState(0);
  // On a phone the notice folds to three lines, so the first question isn't a screen away.
  const [noticeOpen, setNoticeOpen] = useState(false);

  const total = questions.length + (askIdentity ? 2 : 0);

  /** How many questions have something in them, for the progress bar. */
  function recount() {
    const el = formRef.current;
    if (!el) return;
    const fd = new FormData(el);
    let n = 0;
    if (askIdentity) {
      if (String(fd.get("name") ?? "").trim()) n++;
      if (String(fd.get("email") ?? "").trim()) n++;
    }
    for (const q of questions) {
      if (q.type === "video") {
        if (videos[q.id]) n++;
        continue;
      }
      const v = fd.getAll(q.id);
      if (v.some((x) => (typeof x === "string" ? x.trim() : x.size > 0))) n++;
    }
    setFilled(n);
  }
  useEffect(recount, [videos]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bring back a draft saved on this device, once, after the fields are bound.
  const [savedNote, setSavedNote] = useState("");
  useEffect(() => {
    const el = formRef.current;
    const d = readDraft(endpoint);
    if (!el || !d) return;
    for (const [name, vals] of Object.entries(d.values)) {
      const fields = Array.from(el.elements).filter((f) => (f as HTMLInputElement).name === name) as (HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)[];
      for (const f of fields) {
        if (f instanceof HTMLInputElement && (f.type === "radio" || f.type === "checkbox")) f.checked = vals.includes(f.value);
        else if (f instanceof HTMLInputElement && f.type === "file") continue;
        else if (f instanceof HTMLSelectElement) f.value = vals[0] ?? "";
        else restore(name, f, vals[0] ?? "", d.telemetry[name]);
      }
    }
    setSavedNote(t.draftRestored);
    recount();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Keep the draft on this device as the person writes. */
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function saveDraft() {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      const el = formRef.current;
      if (!el) return;
      const values: Record<string, string[]> = {};
      for (const [k, v] of new FormData(el).entries()) {
        if (typeof v !== "string" || k === "trap" || k.startsWith("cf-")) continue;
        (values[k] ??= []).push(v);
      }
      if (writeDraft(endpoint, { v: 1, values, telemetry: peek(), savedAt: Date.now() })) setSavedNote(t.draftSaved);
    }, 600);
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (inFlight.current) return;
    if (!requestId.current) requestId.current = newRequestId();
    const fd = new FormData(e.currentTarget);
    const answers: Record<string, string> = {};
    const files: [string, File][] = [];
    for (const q of questions) {
      if (q.type === "video") {
        const v = videos[q.id];
        if (v) files.push([q.id, v]);
        continue;
      }
      if (q.type === "file") {
        const f = fd.get(q.id);
        if (f instanceof File && f.size > 0) files.push([q.id, f]);
        continue;
      }
      answers[q.id] = q.type === "multi_choice" ? fd.getAll(q.id).map(String).join("\n") : String(fd.get(q.id) ?? "");
    }
    const tooBig = files.find(([id, f]) => f.size > (questions.find((q) => q.id === id)?.type === "video" ? MAX_VIDEO_BYTES : MAX_FILE_BYTES));
    if (tooBig) {
      setErrors({ [tooBig[0]]: t.fileTooLarge });
      setMessage(t.needsAnotherLook);
      return;
    }
    setSending(true);
    inFlight.current = true;
    setMessage("");
    const payload = JSON.stringify({
      requestId: requestId.current,
      // Their own time zone, so an interview time in an email reads in it.
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
      // A teammate's referral code, when the apply link carried one.
      ref: new URLSearchParams(window.location.search).get("ref") ?? "",
      ...(askPoolConsent ? { poolConsent: fd.get("poolConsent") === "yes" } : {}),
      name: String(fd.get("name") ?? ""),
      email: String(fd.get("email") ?? ""),
      trap: String(fd.get("trap") ?? ""),
      turnstile: String(fd.get("cf-turnstile-response") ?? ""),
      answers,
      telemetry: snapshot(answers),
      recorded: true,
      durationMs: Date.now() - startedAt.current,
    });
    let body: BodyInit = payload;
    if (files.length) {
      const multi = new FormData();
      multi.set("payload", payload);
      for (const [id, f] of files) multi.set(id, f, f.name);
      body = multi;
    }
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: files.length ? undefined : { "content-type": "application/json" },
        body,
      });
      const answer = await res.json().catch(() => ({}));
      if (res.ok) {
        clearDraft(endpoint);
        if (typeof answer.survey === "string" && answer.survey.startsWith("/status/")) setSurvey(answer.survey);
        setDone(true);
        window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      } else {
        // A Turnstile token works once; get a fresh one for the next try.
        (window as unknown as { turnstile?: { reset: () => void } }).turnstile?.reset();
        const fields: Record<string, string> = Object.fromEntries(Object.entries((answer.fields ?? {}) as Record<string, string>).map(([k, v]) => [k, localError(t, v)]));
        setErrors(fields);
        setMessage(fields._form ?? (answer.error ? localError(t, answer.error) : t.somethingWrong));
        const first = Object.keys(answer.fields ?? {})[0];
        if (first) {
          document.getElementById(`q-${first}`)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
          // Focus the field itself, so a screen reader reads the question and its error.
          setTimeout(() => (document.querySelector(`#q-${first} input:not([type=hidden]), #q-${first} textarea, #q-${first} button`) as HTMLElement | null)?.focus({ preventScroll: true }), 50);
        }
      }
    } catch {
      setMessage(t.offline);
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  if (done) {
    const steps = (nextSteps ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
    return (
      <div className="rise text-center py-6 space-y-6">
        <span className="mx-auto grid place-items-center w-14 h-14 rounded-full" style={{ background: "color-mix(in oklch, var(--rt-success) 14%, transparent)", color: "var(--rt-success)" }}>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </span>
        <div className="space-y-1.5">
          <h2 className="h-page text-[24px]">{doneTitle ?? t.doneTitle}</h2>
          <p className="text-rt-muted">{doneText}</p>
        </div>
        <div className="text-left inset p-5 space-y-3 max-w-md mx-auto">
          <p className="eyebrow">{t.whatNext}</p>
          <ol className="space-y-3">
            {(steps.length ? steps : t.defaultNext).map((st, i) => (
              <li key={i} className="flex gap-3 text-[13.5px]">
                <span className="shrink-0 grid place-items-center w-5 h-5 rounded-full bg-rt-surface text-[11px] font-semibold tabular shadow-[var(--rt-shadow-card)]">{i + 1}</span>
                <span className="text-rt-muted">{st}</span>
              </li>
            ))}
          </ol>
        </div>
        {survey && (
          <p className="text-[12.5px] text-rt-muted max-w-md mx-auto">
            {company || "The company"} also asks a short, voluntary demographics survey, kept apart from your application.{" "}
            <a className="underline" href={survey}>
              Answer it, or skip it
            </a>
            .
          </p>
        )}
        {company && <p className="text-xs text-rt-faint">{t.thanksForTime} {company}</p>}
      </div>
    );
  }

  const pct = total ? Math.round((filled / total) * 100) : 0;
  let number = 0;

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      onInput={() => {
        recount();
        saveDraft();
        track("start");
      }}
      onFocus={(e) => {
        const id = (e.target as HTMLElement).closest("[id^='q-']")?.id.slice(2);
        if (id && questions.some((q) => q.id === id)) track(`q:${id}`);
      }}
      onChange={() => {
        recount();
        saveDraft();
      }}
      className="space-y-6"
      noValidate
    >
      {/* Left empty by people, who never see it; software that fills every field fills this one too. */}
      <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
        <label>
          Leave this empty
          <input type="text" name="trap" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>
      <div className="sticky top-0 z-10 -mx-5 md:-mx-7 px-5 md:px-7 py-3 bg-[color-mix(in_oklch,var(--rt-surface)_92%,transparent)] backdrop-blur border-b border-rt-border">
        <div className="flex items-center gap-3 text-[12px] text-rt-muted">
          <span className="tabular">{t.answered(filled, total)}</span>
          {savedNote && <span className="hidden sm:inline text-rt-faint">{savedNote}</span>}
          <div className="flex-1 h-1.5 rounded-full bg-rt-subtle overflow-hidden">
            <div className="h-full rounded-full bg-rt-primary transition-[width] duration-500" style={{ width: `${pct}%` }} />
          </div>
        </div>
      </div>

      <p className="text-[12.5px] text-rt-muted inset p-3.5 flex gap-2.5">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 mt-0.5" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 16v-4" />
          <path d="M12 8h.01" />
        </svg>
        <span className={noticeOpen ? "" : "line-clamp-3 sm:line-clamp-none"}>
          {t.notice}{" "}
          <a className="underline" href="/how-forms-work" target="_blank" rel="noopener">
            {t.whatItRecords}
          </a>
          {privacyNotice && <span className="block mt-1.5">{privacyNotice}</span>}
        </span>
      </p>
      {!noticeOpen && (
        <button type="button" className="sm:hidden -mt-4 text-[12.5px] text-rt-muted underline" onClick={() => setNoticeOpen(true)}>
          {t.readNotice}
        </button>
      )}

      {askIdentity && (
        <div className="grid sm:grid-cols-2 gap-4">
          <Field id="name" label={t.fullName} required requiredText={t.required} error={errors.name}>
            <input className="field" name="name" autoComplete="name" {...fieldProps("name", { required: true, error: errors.name })} />
          </Field>
          <Field id="email" label={t.email} required requiredText={t.required} error={errors.email}>
            <input className="field" name="email" type="email" autoComplete="email" {...fieldProps("email", { required: true, error: errors.email })} />
          </Field>
        </div>
      )}

      {questions.map((q) => {
        number++;
        const fp = fieldProps(q.id, { help: q.help, error: errors[q.id], required: q.required });
        return (
          <Field key={q.id} id={q.id} n={number} label={q.label} help={q.help} required={q.required} requiredText={t.required} error={errors[q.id]}>
            {q.type === "task" ? (
              <>
                {q.brief && (
                  <div
                    className="inset p-4 space-y-2 text-[13.5px] [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_a]:text-rt-primary"
                    dangerouslySetInnerHTML={{ __html: toHtml(q.brief) }}
                  />
                )}
                {q.minutes && <div className="text-xs text-rt-faint">{t.taskMinutes(q.minutes)}</div>}
                <textarea
                  {...fp}
                  className="field min-h-48"
                  name={q.id}
                  ref={bind(q.id)}
                  placeholder={t.taskPlaceholder}
                  onChange={q.maxWords ? (e) => setWords((w) => ({ ...w, [q.id]: wordCount(e.target.value) })) : undefined}
                />
                {q.maxWords && <WordCount t={t} n={words[q.id] ?? 0} max={q.maxWords} />}
              </>
            ) : q.type === "long_text" ? (
              <>
                <textarea
                  {...fp}
                  className="field min-h-32"
                  name={q.id}
                  ref={bind(q.id)}
                  onChange={q.maxWords ? (e) => setWords((w) => ({ ...w, [q.id]: wordCount(e.target.value) })) : undefined}
                />
                {q.maxWords && <WordCount t={t} n={words[q.id] ?? 0} max={q.maxWords} />}
              </>
            ) : WRITTEN_TYPES.includes(q.type) ? (
              <input {...fp} className="field" name={q.id} ref={bind(q.id)} autoComplete="off" />
            ) : q.type === "video" ? (
              <div {...groupProps(q.id, { help: q.help, error: errors[q.id], required: q.required }, false)}>
                <VideoAnswer lang={lang} maxSeconds={q.maxSeconds} onChange={(f) => setVideos((v) => ({ ...v, [q.id]: f }))} />
              </div>
            ) : FILE_TYPES.includes(q.type) ? (
              <>
                <input
                  {...fp}
                  className="field file:mr-3 file:rounded-md file:border-0 file:bg-rt-subtle file:px-2.5 file:py-1 file:text-rt-foreground file:font-medium"
                  type="file"
                  name={q.id}
                  accept={acceptAttr(q.accept)}
                />
                <div className="text-xs text-rt-faint">{t.oneFile(t.accept[q.accept] ?? acceptLabel(q.accept))}</div>
              </>
            ) : q.type === "yes_no" ? (
              <div className="grid grid-cols-2 gap-2 max-w-xs" {...groupProps(q.id, { help: q.help, error: errors[q.id], required: q.required }, true)}>
                {/* The stored answer stays "Yes" or "No" in every language; only the label is translated. */}
                {(["Yes", "No"] as const).map((o) => (
                  <Choice key={o} type="radio" name={q.id} value={o} label={o === "Yes" ? t.yes : t.no} />
                ))}
              </div>
            ) : q.type === "single_choice" || q.type === "multi_choice" ? (
              <div className="grid gap-2" {...groupProps(q.id, { help: q.help, error: errors[q.id], required: q.required }, q.type === "single_choice")}>
                {q.options.map((o) => (
                  <Choice key={o} type={q.type === "single_choice" ? "radio" : "checkbox"} name={q.id} value={o} />
                ))}
              </div>
            ) : (
              <input
                {...fp}
                className="field"
                name={q.id}
                type={q.type === "email" ? "email" : q.type === "url" ? "url" : q.type === "phone" ? "tel" : "text"}
                inputMode={q.type === "number" ? "decimal" : undefined}
                placeholder={q.type === "url" ? "https://" : undefined}
              />
            )}
          </Field>
        );
      })}

      {turnstileSiteKey && (
        <>
          <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" strategy="afterInteractive" />
          <div className="cf-turnstile" data-sitekey={turnstileSiteKey} data-size="flexible" />
        </>
      )}

      {askPoolConsent && (
        <label className="flex gap-2.5 items-start text-[13.5px] text-rt-muted">
          <input type="checkbox" name="poolConsent" value="yes" className="mt-1" />
          <span>{t.poolConsent(company ?? "")}</span>
        </label>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-2">
        <button className="btn btn-primary h-10 px-5 text-[14px]" disabled={sending}>
          {sending ? t.sending : (submitLabel ?? t.submit)}
        </button>
        <span role="status" aria-live="polite" className="text-rt-destructive text-[13px]">
          {message}
        </span>
      </div>
    </form>
  );
}

/** What ties a control to its question: the label it's named by, its hint and error, whether it's required and wrong. */
function fieldProps(id: string, opts: { help?: string; error?: string; required?: boolean }) {
  const describedBy = [opts.error ? `q-${id}-error` : "", opts.help ? `q-${id}-help` : ""].filter(Boolean).join(" ");
  return {
    id: `f-${id}`,
    "aria-labelledby": `q-${id}-label`,
    ...(describedBy ? { "aria-describedby": describedBy } : {}),
    ...(opts.required ? { "aria-required": true as const } : {}),
    ...(opts.error ? { "aria-invalid": true as const } : {}),
  };
}

/** The same for a set of radios or checkboxes: the group carries the name, each option its own label. */
function groupProps(id: string, opts: { help?: string; error?: string; required?: boolean }, radio: boolean) {
  const { id: _id, ...rest } = fieldProps(id, opts);
  return { role: radio ? "radiogroup" : "group", ...rest };
}

function WordCount({ t, n, max }: { t: ApplyStrings; n: number; max: number }) {
  return <div className={`text-xs tabular ${n > max ? "text-rt-pasted" : "text-rt-faint"}`}>{t.words(n, max)}</div>;
}

/** A radio or checkbox drawn as a whole tappable row, which is what thumbs need. */
function Choice({ type, name, value, label }: { type: "radio" | "checkbox"; name: string; value: string; label?: string }) {
  return (
    <label className="flex items-center gap-2.5 min-h-11 px-3.5 rounded-lg cursor-pointer bg-rt-surface shadow-[0_0_0_1px_var(--rt-border)] hover:bg-rt-subtle has-[:checked]:shadow-[0_0_0_2px_var(--rt-primary)] has-[:checked]:bg-rt-primary-tint transition">
      <input type={type} name={name} value={value} className="accent-[var(--rt-primary)]" /> <span className="text-[14px]">{label ?? value}</span>
    </label>
  );
}

function Field({
  id,
  n,
  label,
  help,
  required,
  requiredText = "(required)",
  error,
  children,
}: {
  id: string;
  n?: number;
  label: string;
  help?: string;
  required?: boolean;
  requiredText?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div id={`q-${id}`} className="space-y-2 scroll-mt-24">
      <div className="flex gap-2.5">
        {n != null && <span className="font-mono text-[11px] text-rt-faint pt-[3px] tabular">{String(n).padStart(2, "0")}</span>}
        <div className="space-y-0.5">
          <div id={`q-${id}-label`} className="font-medium text-[14.5px] leading-snug">
            {label}
            {required && (
              <span className="text-rt-faint">
                {" "}
                <span aria-hidden="true">*</span>
                <span className="sr-only">{requiredText}</span>
              </span>
            )}
          </div>
          {help && (
            <div id={`q-${id}-help`} className="text-[12.5px] text-rt-muted">
              {help}
            </div>
          )}
        </div>
      </div>
      {children}
      {error && (
        <div id={`q-${id}-error`} className="text-[12.5px] text-rt-destructive">
          {error}
        </div>
      )}
    </div>
  );
}

/** A random id for one send. crypto.randomUUID needs a secure context, so fall back to getRandomValues. */
function newRequestId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}
