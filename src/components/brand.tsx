/**
 * The mark and lockup, drawn from the brand kit's geometry (brand/BRAND.md):
 * tile rx 15, head r8 at 32,24, shoulders 32x7, a line beneath at 55%. The
 * tile is the foreground ink and the person is cut out of it, so it inverts
 * with the theme on its own.
 */
export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="15" fill="var(--rt-foreground)" />
      <circle cx="32" cy="24" r="8" fill="var(--rt-background)" />
      <rect x="16" y="37" width="32" height="7" rx="3.5" fill="var(--rt-background)" />
      <rect x="22" y="47" width="20" height="5" rx="2.5" fill="var(--rt-background)" opacity=".55" />
    </svg>
  );
}

/** `wordClass` lets a tight header keep only the mark on a narrow phone, leaving the name for screen readers. */
export function Lockup({ size = 15, wordClass = "" }: { size?: number; wordClass?: string }) {
  return (
    <span className="inline-flex items-center font-semibold tracking-tight" style={{ fontSize: size, gap: size * 0.36 }}>
      <Mark size={Math.round(size * 1.2)} />
      <span className={wordClass || undefined}>
        recruited<span className="text-rt-muted">.tools</span>
      </span>
    </span>
  );
}

/**
 * The line at the foot of every public page: "Hiring with recruited.tools",
 * linking to the landing page. `from` names the page kind (apply, careers…),
 * never a slug or token, so the link carries nothing about the applicant or
 * the workspace. The site reads it to count which pages bring people in.
 */
export function PoweredBy({ from, label = "Hiring with", className = "" }: { from: string; label?: string; className?: string }) {
  return (
    <footer className={`text-xs text-rt-faint flex items-center justify-center gap-2 ${className}`.trim()}>
      <a
        href={`https://recruited.tools/?from=${encodeURIComponent(from)}`}
        target="_blank"
        rel="noopener"
        className="inline-flex items-center gap-2 hover:text-rt-muted transition-colors"
      >
        <span>{label}</span> <Lockup size={12} />
      </a>
    </footer>
  );
}
