"use client";

import { useState } from "react";
import { addApplicantAction } from "@/server/actions";
import { parseProfile } from "@/lib/profile-parse";
import { ActionForm } from "@/components/forms";

/**
 * Add someone by hand: a referral, someone who applied inside a board, someone
 * you found. Paste their resume or LinkedIn profile and Fill in proposes the
 * name, email, phone and links it can see; you check them before adding. It
 * never guesses an email it can't see.
 */
export function AddApplicant({ jobId, listings }: { jobId: string; listings: { id: string; label: string }[] }) {
  const [pasted, setPasted] = useState("");
  const [f, setF] = useState({ name: "", email: "", phone: "", links: "" });
  const [filled, setFilled] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <ActionForm action={addApplicantAction.bind(null, jobId)} submit="Add them">
      <label className="block space-y-1">
        <span className="text-[12px] text-rt-muted">Paste a resume or a LinkedIn profile (optional)</span>
        <textarea className="field min-h-28 text-[12.5px]" name="pasted" value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Select everything on their profile, copy, and paste it here." />
      </label>
      {pasted.trim() && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn text-xs"
            onClick={() => {
              const p = parseProfile(pasted);
              setF({ name: p.name || f.name, email: p.email || f.email, phone: p.phone || f.phone, links: p.links.length ? p.links.join("\n") : f.links });
              const found = [p.name && "name", p.email && "email", p.phone && "phone", p.links.length && "links"].filter(Boolean);
              setFilled(found.length ? `Filled in the ${found.join(", ")}. Check each before adding.` : "Couldn't find a name, email or link in that. Type them in below.");
            }}
          >
            Fill in from this
          </button>
          {filled && <span className="text-[12px] text-rt-muted">{filled}</span>}
          <label className="flex items-center gap-2 text-[12.5px] text-rt-muted">
            <input type="checkbox" name="keep" defaultChecked /> Keep the pasted text as a note
          </label>
        </div>
      )}
      <div className="grid sm:grid-cols-2 gap-2">
        <input className="field" name="name" placeholder="Full name" aria-label="Full name" value={f.name} onChange={set("name")} required />
        <input className="field" name="email" type="email" placeholder="Email" aria-label="Email" value={f.email} onChange={set("email")} required />
        <input className="field" name="phone" placeholder="Phone (optional)" aria-label="Phone" value={f.phone} onChange={set("phone")} />
        <input className="field" name="source" placeholder="Where from: referral, Upwork, sourced" aria-label="Where they came from" />
      </div>
      <textarea className="field min-h-14 text-[12.5px]" name="links" placeholder="Links, one per line (optional)" aria-label="Links" value={f.links} onChange={set("links")} />
      {listings.length > 0 && (
        <select className="field" name="listingId" defaultValue="" aria-label="The listing they answered">
          <option value="">Not from one of this job&apos;s listings</option>
          {listings.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      )}
    </ActionForm>
  );
}
