"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import type { ActionState } from "@/server/actions";
import { claudeLink } from "@/lib/claude-link";
import { MCP_CLIENTS } from "@/lib/mcp/clients";

/**
 * Where a form says how it went. The live region is always on the page, so a
 * screen reader announces the error or the confirmation when it appears.
 */
export function Said({ error, ok, className = "" }: { error?: string | null; ok?: string | null; className?: string }) {
  return (
    <span role="status" aria-live="polite" className={className}>
      {error ? <span className="text-rt-destructive">{error}</span> : ok ? <span className="text-rt-muted">{ok}</span> : null}
    </span>
  );
}

/** A form bound to a server action, showing its error or confirmation under the button. */
export function ActionForm({
  action,
  children,
  submit,
  className = "",
}: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  children: React.ReactNode;
  submit: string;
  className?: string;
}) {
  const [state, run, pending] = useActionState(action, undefined);
  const ref = useRef<HTMLFormElement>(null);
  const was = useRef(false);
  useEffect(() => {
    // Clear the form after a save that worked, as React would; keep what was typed when it didn't.
    if (was.current && !pending && !state?.error) ref.current?.reset();
    was.current = pending;
  }, [pending, state]);
  return (
    <form
      ref={ref}
      // Submitted by hand rather than through action={run}: React clears a form after every action,
      // so an error ("that code doesn't match") would wipe everything the person typed.
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => run(data));
      }}
      className={`space-y-3 ${className}`}
    >
      {children}
      <div className="flex items-center gap-3">
        <button className="btn btn-primary" disabled={pending}>
          {pending ? "Working…" : submit}
        </button>
        <Said error={state?.error} ok={state?.ok} />
      </div>
    </form>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn text-xs"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      <span aria-live="polite">{done ? "Copied" : label}</span>
    </button>
  );
}

/** A time in the viewer's own time zone. Rendered in the browser, since the server doesn't know it. */
export function LocalTime({ iso, withTime = true }: { iso: string; withTime?: boolean }) {
  const [text, setText] = useState(iso.slice(0, 10));
  useEffect(() => {
    const d = new Date(iso);
    setText(
      d.toLocaleString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        ...(withTime ? { hour: "numeric", minute: "2-digit", timeZoneName: "short" } : {}),
      }),
    );
  }, [iso, withTime]);
  return <time dateTime={iso}>{text}</time>;
}

/** A datetime-local picker that submits an ISO string with the viewer's offset, so the server stores the moment they meant. */
/** A hidden field holding the browser's time zone, or the saved one until the browser says. */
export function TimeZoneField({ name, saved }: { name: string; saved: string }) {
  const [tz, setTz] = useState(saved);
  useEffect(() => setTz(Intl.DateTimeFormat().resolvedOptions().timeZone || saved), [saved]);
  return <input type="hidden" name={name} value={tz} />;
}

export function DateTimeInput({ name }: { name: string }) {
  const [iso, setIso] = useState("");
  return (
    <>
      <input type="datetime-local" className="field" onChange={(e) => setIso(e.target.value ? new Date(e.target.value).toISOString() : "")} />
      <input type="hidden" name={name} value={iso} />
    </>
  );
}

/**
 * The MCP connection URL. Only its hash is stored, so the full URL shows only
 * when it was just made; after that the screen shows its last characters and
 * offers a new one.
 */
export function ConnectionUrl({ url, masked, rotate }: { url?: string; masked: string; rotate: () => Promise<{ url: string }> }) {
  const [shown, setShown] = useState(url);
  const [pending, setPending] = useState(false);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <code className="text-xs inset px-2.5 py-2 break-all flex-1">{shown ?? masked}</code>
        {shown && <CopyButton text={shown} label="Copy URL" />}
      </div>
      {shown ? (
        <p className="text-[12.5px] text-rt-faint">Copy it now. Recruited keeps only a fingerprint of it, so it isn&apos;t shown again; if you lose it, make a new one.</p>
      ) : (
        <p className="text-[12.5px] text-rt-faint">For safety the full URL is shown only when it&apos;s made. If you need it again, make a new one and paste that into Claude.</p>
      )}
      <button
        type="button"
        className="btn btn-quiet text-xs"
        disabled={pending}
        onClick={async () => {
          if (!shown || confirm("Make a new URL? The current one stops working at once, and Claude needs the new one.")) {
            setPending(true);
            try {
              setShown((await rotate()).url);
            } finally {
              setPending(false);
            }
          }
        }}
      >
        {pending ? "Working…" : "Make a new URL (the old one stops working)"}
      </button>
      <ClientRecipes url={shown} />
    </div>
  );
}

/**
 * How to add the URL to each client, from src/lib/mcp/clients.ts. Claude is
 * open by default. Until a URL has just been made, the recipes show a
 * placeholder where it goes.
 */
function ClientRecipes({ url }: { url?: string }) {
  const u = url ?? "YOUR_CONNECTION_URL";
  return (
    <div className="pt-2 divide-y divide-rt-border border-y border-rt-border">
      {MCP_CLIENTS.map((c, i) => (
        <details key={c.id} open={i === 0} className="py-2.5 group">
          <summary className="cursor-pointer flex items-baseline gap-2 text-[13.5px]">
            <span className="font-medium">{c.name}</span>
            <span className="text-[12.5px] text-rt-faint">{c.tagline}</span>
          </summary>
          <ol className="mt-2 list-decimal pl-5 text-rt-muted space-y-2 marker:text-rt-faint text-[13px]">
            {c.steps(u).map((s, j) => (
              <li key={j} className="space-y-1.5">
                <span>{s.text}</span>
                {s.code && (
                  <div className="flex items-start gap-2">
                    <pre className="text-xs inset px-2.5 py-2 whitespace-pre-wrap break-all flex-1" aria-label={s.codeLabel}>
                      {s.code}
                    </pre>
                    {url && <CopyButton text={s.code} />}
                  </div>
                )}
              </li>
            ))}
          </ol>
          <div className="mt-2 flex flex-wrap items-center gap-3 pl-5 text-[12.5px]">
            {c.launch && url && (
              <a
                className="btn btn-primary text-xs"
                href={c.launch.href(url)}
                target="_blank"
                rel="noreferrer"
                onClick={() => navigator.clipboard?.writeText(url).catch(() => {})}
              >
                {c.launch.label}
              </a>
            )}
            <a className="link" href={c.docs} target="_blank" rel="noreferrer">
              {c.docsLabel ?? `${c.name} docs`}
            </a>
          </div>
        </details>
      ))}
    </div>
  );
}


/**
 * A sentence to say to Claude, as something to press rather than retype: Copy,
 * and Open in Claude, which starts a new chat with it filled in. When this
 * person hasn't connected Claude yet, it says so and links to the step.
 */
export function AskClaude({ prompt, connected = true, compact = false }: { prompt: string; connected?: boolean; compact?: boolean }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 ${compact ? "" : "justify-center"}`}>
      <span className="text-rt-muted text-[13px]">
        Ask Claude: <span className="text-rt-foreground">&ldquo;{prompt}&rdquo;</span>
      </span>
      <span className="inline-flex gap-1.5">
        <CopyButton text={prompt} />
        <a className="btn text-xs" href={claudeLink(prompt)} target="_blank" rel="noreferrer">
          Open in Claude
        </a>
      </span>
      {!connected && (
        <a className="text-[12.5px] text-rt-faint underline basis-full" href="/settings?tab=claude">
          Connect Claude first, so it can reach Recruited
        </a>
      )}
    </div>
  );
}

const FULL: Intl.DateTimeFormatOptions = { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" };

/**
 * A short date ("Dec 14", or "Dec 14, 3:05 PM" with time) with the full date
 * and time on hover, both in the viewer's own time zone. The server renders a
 * UTC guess and the browser corrects it after load.
 */
export function When({ date, time = false }: { date: Date | string; time?: boolean }) {
  const iso = typeof date === "string" ? date : date.toISOString();
  const fmt = (tz?: string) => {
    const d = new Date(iso);
    const short = d.toLocaleString("en-US", { month: "short", day: "numeric", ...(time ? { hour: "numeric", minute: "2-digit" } : {}), ...(tz ? { timeZone: tz } : {}) });
    return { short, full: d.toLocaleString("en-US", { ...FULL, ...(tz ? { timeZone: tz } : {}) }) };
  };
  const [text, setText] = useState(() => fmt("UTC"));
  useEffect(() => setText(fmt()), [iso, time]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <time dateTime={iso} title={text.full} className="underline decoration-dotted decoration-rt-border underline-offset-2">
      {text.short}
    </time>
  );
}
