/** How a job's workplace reads on public pages. Pure. */
export const PLACE: Record<string, string> = { remote: "Remote", hybrid: "Hybrid", onsite: "On site" };

/**
 * "Remote · Manila", but "Remote, Philippines or Latin America" alone when the
 * location already says remote, rather than "Remote · Remote, …".
 */
export function whereLine(workplace: string, location: string): string {
  const label = PLACE[workplace] ?? workplace;
  const loc = location.trim();
  if (!label) return loc;
  if (!loc) return label;
  const word = label.toLowerCase().replace(/\s+/g, "[ -]?");
  return new RegExp(`\\b${word}\\b`, "i").test(loc) ? loc : `${label} · ${loc}`;
}
