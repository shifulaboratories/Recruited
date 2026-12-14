"use client";

/**
 * The last resort: the root layout itself failed, so none of the app's styles
 * or components can be trusted to load. Plain HTML with inline styles.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: 520, margin: "64px auto", padding: "0 16px", color: "#1d1d20" }}>
        <h1 style={{ fontSize: 20, fontWeight: 600 }}>This page didn&apos;t load</h1>
        <p style={{ color: "#5d5f66", lineHeight: 1.5 }}>Something went wrong on the server. Try again in a moment.</p>
        <button onClick={reset} style={{ padding: "8px 14px", borderRadius: 8, border: "1px solid #d6d7db", background: "#fff", cursor: "pointer" }}>
          Try again
        </button>
        {error.digest && <p style={{ marginTop: 24, fontSize: 12, color: "#8a8c93", fontFamily: "monospace" }}>Reference {error.digest}</p>}
      </body>
    </html>
  );
}
