"use client";

import { useState } from "react";

type Report = { created: Record<string, number>; newAddresses: number; filesMissing: number; company: string; dryRun: boolean };

const NAMES: Record<string, string> = { Job: "jobs", Application: "applicants", Listing: "listings", Form: "forms", Message: "messages", Interview: "interviews", Upload: "files" };

function summary(r: Report) {
  const parts = Object.entries(NAMES)
    .map(([k, label]) => `${r.created[k] ?? 0} ${label}`)
    .join(", ");
  const extra = [
    r.newAddresses ? `${r.newAddresses} link${r.newAddresses === 1 ? " was" : "s were"} taken here and get a new address` : "",
    r.filesMissing ? `${r.filesMissing} file${r.filesMissing === 1 ? "" : "s"} aren't in this backup` : "",
  ].filter(Boolean);
  return `${parts}.${extra.length ? ` ${extra.join("; ")}.` : ""}`;
}

/**
 * Restore a backup: read the file, check it with a dry run and say what it
 * holds, then write it on a second press. The server refuses a workspace that
 * already has jobs.
 */
export function RestoreBackup() {
  const [file, setFile] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(text: string, dryRun: boolean) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/files/workspace${dryRun ? "?dry_run=1" : ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: text });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error ?? "That didn't work.");
        setReport(null);
      } else {
        setReport(body);
        if (!dryRun) window.location.assign("/jobs");
      }
    } catch {
      setError("The server didn't answer. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <input
        type="file"
        accept="application/json,.json"
        aria-label="Backup file"
        className="text-[13px]"
        disabled={busy}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          setReport(null);
          if (!f) return setFile(null);
          const text = await f.text();
          setFile(text);
          await send(text, true);
        }}
      />
      {report?.dryRun && (
        <div className="inset p-3 space-y-2 text-[13px]">
          <p>This backup holds {summary(report)}</p>
          <button type="button" className="btn btn-primary text-xs" disabled={busy || !file} onClick={() => file && send(file, false)}>
            {busy ? "Restoring…" : "Restore it here"}
          </button>
        </div>
      )}
      {error && <p className="text-rt-destructive text-[13px]">{error}</p>}
    </div>
  );
}
