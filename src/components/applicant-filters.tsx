"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { deleteViewAction, saveViewAction, type ActionState } from "@/server/actions";
import { STAGE_LABEL } from "@/components/provenance";
import type { Filters } from "@/lib/data/views";

const LAST = "rt-applicants-last";
const STAGES = ["NEW", "SCREEN", "INTERVIEW", "OFFER", "HIRED", "REJECTED"];


/**
 * The filters on Applicants. Each one is a query string key, so a filtered
 * list is a link you can bookmark or save as a view. Changing a select applies
 * it at once; the search box applies on Enter.
 *
 * The last filters are kept in this browser: opening Applicants with none
 * comes back to them, and Clear forgets them. A display preference, so it
 * stays on the device.
 */
export function ApplicantFilters({ filters, jobs, query }: { filters: Filters; jobs: { id: string; title: string }[]; query: string }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [, start] = useTransition();

  useEffect(() => {
    try {
      if (query) localStorage.setItem(LAST, query);
      else if (!new URLSearchParams(location.search).has("all")) {
        const last = localStorage.getItem(LAST);
        if (last) router.replace(`/applications?${last}`);
      }
    } catch {
      // No storage (a private window): nothing is remembered.
    }
  }, [query, router]);

  const apply = () => {
    const data = new FormData(form.current!);
    const p = new URLSearchParams();
    for (const [k, v] of data.entries()) if (typeof v === "string" && v.trim()) p.set(k, v.trim());
    if (p.get("sort") === "tier") p.delete("sort");
    start(() => router.push(p.toString() ? `/applications?${p}` : "/applications?all=1"));
  };
  const clear = () => {
    try {
      localStorage.removeItem(LAST);
    } catch {}
    start(() => router.push("/applications?all=1"));
  };

  return (
    <form
      ref={form}
      role="search"
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
      <div className="w-full sm:w-64">
        <input className="field field-sm" type="search" name="q" defaultValue={filters.q} placeholder="Find by name, email or role" aria-label="Find an applicant" />
      </div>
      <select className="field field-sm w-auto max-w-[220px]" name="job" defaultValue={filters.job} onChange={apply} aria-label="Role">
        <option value="">Every role</option>
        {jobs.map((j) => (
          <option key={j.id} value={j.id}>
            {j.title}
          </option>
        ))}
      </select>
      <select className="field field-sm w-auto" name="stage" defaultValue={filters.stage} onChange={apply} aria-label="Stage">
        <option value="">Any stage</option>
        {STAGES.map((s) => (
          <option key={s} value={s}>
            {STAGE_LABEL[s]}
          </option>
        ))}
      </select>
      <select className="field field-sm w-auto" name="tier" defaultValue={filters.tier} onChange={apply} aria-label="Tier">
        <option value="">Any tier</option>
        <option value="A">A tier</option>
        <option value="B">B tier</option>
        <option value="C">C tier</option>
      </select>
      <select className="field field-sm w-auto" name="met" defaultValue={filters.met} onChange={apply} aria-label="Must-haves">
        <option value="">Must-haves: any</option>
        <option value="yes">Meets must-haves</option>
        <option value="no">Misses a must-have</option>
      </select>
      <select className="field field-sm w-auto" name="sort" defaultValue={filters.sort || "tier"} onChange={apply} aria-label="Order">
        <option value="tier">A tier first</option>
        <option value="newest">Newest first</option>
      </select>
      <button className="btn text-xs">Find</button>
      {query && (
        <button type="button" className="btn btn-quiet text-xs" onClick={clear}>
          Clear
        </button>
      )}
    </form>
  );
}

/** Saved views as links, each with a remove button, and a way to save what's on screen now. */
export function SavedViews({ views, query }: { views: { id: string; name: string; query: string }[]; query: string }) {
  const [saving, setSaving] = useState(false);
  const [state, setState] = useState<ActionState>();
  const [pending, start] = useTransition();
  const current = views.find((v) => v.query === query);
  if (!views.length && !query) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
      {views.length > 0 && <span className="text-rt-faint mr-1">Views</span>}
      {views.map((v) => (
        <span key={v.id} className={`inline-flex items-center rounded-full border ${v.query === query ? "border-rt-primary bg-rt-primary-tint text-rt-foreground" : "border-rt-border text-rt-muted"}`}>
          <a href={`/applications?${v.query}`} className="pl-2.5 pr-1 py-0.5 hover:text-rt-foreground" aria-current={v.query === query ? "true" : undefined}>
            {v.name}
          </a>
          <button
            type="button"
            className="pr-2 pl-0.5 text-rt-faint hover:text-rt-foreground"
            aria-label={`Remove the view ${v.name}`}
            title="Remove this view"
            disabled={pending}
            onClick={() => start(() => deleteViewAction(v.id))}
          >
            ×
          </button>
        </span>
      ))}
      {query && !current && !saving && (
        <button type="button" className="btn btn-quiet text-xs" onClick={() => setSaving(true)}>
          Save this view
        </button>
      )}
      {saving && (
        <form
          className="inline-flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            start(async () => {
              const r = await saveViewAction(undefined, data);
              setState(r);
              if (!r?.error) setSaving(false);
            });
          }}
        >
          <input type="hidden" name="query" value={query} />
          <input className="field h-7 w-44 text-[12.5px]" name="name" placeholder="A tier, not yet screened" aria-label="Name this view" autoFocus maxLength={40} />
          <button className="btn btn-primary text-xs" disabled={pending}>
            Save
          </button>
          <button type="button" className="btn btn-quiet text-xs" onClick={() => setSaving(false)}>
            Cancel
          </button>
        </form>
      )}
      {state?.error && <span className="text-rt-destructive">{state.error}</span>}
    </div>
  );
}
