/**
 * The look of a page applicants see, set by the company (Settings, Company, or
 * update_company's public_theme): the brand's dark by default, light, or the
 * applicant's own device. The tokens switch on <html data-theme>, so a tiny
 * script sets it as the page is parsed, before the first paint of the content
 * below it. "system" leaves it to prefers-color-scheme. Nothing is stored in
 * the applicant's browser.
 */
export function PublicTheme({ theme }: { theme?: string | null }) {
  const set = theme === "light" || theme === "dark" ? theme : null;
  const js = set ? `document.documentElement.dataset.theme=${JSON.stringify(set)}` : `delete document.documentElement.dataset.theme`;
  return <script dangerouslySetInnerHTML={{ __html: js }} />;
}

/** The brand's glow behind the top of a public page, as the apply page has it. */
export function PublicGlow() {
  return (
    <div
      aria-hidden="true"
      className="absolute inset-x-0 top-0 h-[420px] -z-10 pointer-events-none"
      style={{
        background:
          "radial-gradient(60% 80% at 20% 0%, color-mix(in oklch, var(--rt-primary) 13%, transparent), transparent 70%), radial-gradient(40% 60% at 90% 10%, color-mix(in oklch, var(--rt-ai) 8%, transparent), transparent 70%)",
      }}
    />
  );
}
