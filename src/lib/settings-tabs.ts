/**
 * Settings' tabs and which ones a role sees, in one place: the Settings page
 * draws them and the quick switcher (Cmd+K) offers them. Pure.
 */
export const SETTINGS_TABS = [
  { key: "claude", label: "Claude" },
  { key: "company", label: "Company" },
  { key: "mailbox", label: "Mailbox" },
  { key: "templates", label: "Templates" },
  { key: "team", label: "Team" },
  { key: "account", label: "Account" },
  { key: "advanced", label: "Advanced" },
  { key: "health", label: "Health" },
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number]["key"];

/** Owners see every tab (Health only on the instance owner's own workspace), recruiters four, everyone else two. */
export function visibleSettingsTabs(role: string, instanceOwner: boolean): SettingsTab[] {
  if (role === "OWNER") return ["claude", "company", "mailbox", "templates", "team", "account", "advanced", ...(instanceOwner ? (["health"] as const) : [])];
  if (role === "RECRUITER") return ["claude", "templates", "team", "account"];
  return ["claude", "account"];
}
