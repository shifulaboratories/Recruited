"use client";

import { useState } from "react";
import { CopyButton } from "@/components/forms";

/**
 * Makes the browser extension's link and shows it once: only its fingerprint is
 * kept, as with Claude's connection URL. Making another replaces the last.
 */
export function ExtensionLink({ make, has }: { make: () => Promise<{ url: string }>; has: boolean }) {
  const [url, setUrl] = useState<string>();
  const [pending, setPending] = useState(false);
  return (
    <div className="space-y-2">
      {url ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <code className="text-xs inset px-2.5 py-2 break-all flex-1">{url}</code>
            <CopyButton text={url} label="Copy link" />
          </div>
          <p className="text-[12.5px] text-rt-faint">Paste it into the extension now. It isn&apos;t shown again; if you lose it, make a new one.</p>
        </>
      ) : (
        <button
          type="button"
          className="btn"
          disabled={pending}
          onClick={async () => {
            if (has && !confirm("Make a new link? The extension's current one stops working at once.")) return;
            setPending(true);
            try {
              setUrl((await make()).url);
            } finally {
              setPending(false);
            }
          }}
        >
          {pending ? "Working…" : has ? "Make a new link for the extension" : "Make a link for the extension"}
        </button>
      )}
    </div>
  );
}
