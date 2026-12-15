import Link from "next/link";
import { requireSeat } from "@/lib/auth";
import { logout } from "@/server/actions";
import { navCounts } from "@/lib/data/jobs";
import { Lockup } from "@/components/brand";
import { Nav, TabBar } from "@/components/nav";
import { Icon } from "@/components/ui";
import { NavPending } from "@/components/nav-pending";
import { WORKFLOWS, workflowLink } from "@/lib/workflows";
import { QuickSwitcher, QuickSwitcherButton, QuickSwitcherIcon } from "@/components/quick-switcher";
import { ThemeToggle } from "@/components/theme";
import { seesEverything } from "@/lib/team";
import { Suspense } from "react";
import { Help, Tour } from "@/components/help";
import { Spotlight } from "@/components/spotlight";
import { Offline } from "@/components/offline";
import { SETTINGS_TABS, visibleSettingsTabs } from "@/lib/settings-tabs";

const PLACE_LABEL: Record<string, string> = { "/jobs": "Jobs", "/applications": "Applicants", "/interviews": "Your interviews", "/settings": "Settings" };
const SETTINGS_LABEL = Object.fromEntries(SETTINGS_TABS.map((t) => [t.key, t.label])) as Record<string, string>;

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { person: user, seat, userId } = await requireSeat();
  const panel = !!seat.panelId;
  const { open, applicants } = panel ? { open: 0, applicants: 0 } : await navCounts(userId, { jobIds: seat.jobIds });
  // An interviewer sees only their interviews; everyone else the jobs and applicants they reach.
  const only = panel ? ["/interviews", "/settings"] : ["/jobs", "/applications", "/settings"];
  // The Settings tabs this role sees, as the Settings page decides them.
  const settingsTabs = visibleSettingsTabs(seat.role, seat.role === "OWNER" && user.role === "OWNER");
  return (
    <div className="min-h-screen md:grid md:grid-cols-[232px_1fr]">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <aside aria-label="Sidebar" className="relative md:sticky top-0 z-20 md:h-screen flex md:flex-col items-center md:items-stretch gap-3 md:gap-6 px-4 py-3 md:p-4 md:pt-5 bg-[color-mix(in_oklch,var(--rt-canvas)_85%,transparent)] backdrop-blur md:backdrop-blur-none border-b md:border-b-0 border-rt-border">
        <Link href={panel ? "/interviews" : "/jobs"} className="px-1.5">
          <Lockup wordClass="max-[399px]:sr-only" />
        </Link>
        <QuickSwitcherButton />
        <div className="hidden md:block">
          <Nav counts={{ "/jobs": open, "/applications": applicants }} only={only} />
        </div>
        <div className="hidden md:block mt-auto space-y-4">
          {!panel && (
          <div className="card spot p-3.5 text-[12.5px] space-y-1.5" data-tour="claude">
            <p className="flex items-center gap-1.5 font-medium">
              <Icon name="sparkle" size={13} className="text-rt-ai" />
              Try asking Claude
            </p>
            {WORKFLOWS.filter((w) => w.key === "morning_brief" || w.key === "review_applicants").map((w) => (
              <a key={w.key} className="block text-rt-muted leading-snug hover:text-rt-foreground" href={workflowLink(w.key)} target="_blank" rel="noreferrer">
                {w.title} <span className="text-rt-faint">Open in Claude</span>
              </a>
            ))}
            <Link className="block text-rt-faint leading-snug hover:text-rt-foreground" href="/settings?tab=claude">
              More workflows
            </Link>
          </div>
          )}
          <form action={logout} className="flex items-center gap-1 px-1.5">
            <span className="text-xs text-rt-faint truncate flex-1" title={user.email}>
              {user.email}
            </span>
            <ThemeToggle />
            <button className="icon-btn" title="Sign out" aria-label="Sign out">
              <Icon name="out" size={14} />
            </button>
          </form>
        </div>
        <form action={logout} className="ml-auto md:hidden flex items-center gap-1 -mr-2">
          <QuickSwitcherIcon />
          <ThemeToggle />
          <button className="icon-btn tap" title="Sign out" aria-label="Sign out">
            <Icon name="out" size={17} />
          </button>
        </form>
      </aside>
      {/* Outside the sidebar: its backdrop blur on phones would trap a fixed overlay inside it. */}
      <QuickSwitcher
        places={only.map((href) => ({ href, label: PLACE_LABEL[href] }))}
        settings={settingsTabs.map((key) => ({ key, label: SETTINGS_LABEL[key] }))}
        canCreate={seesEverything(seat.role)}
      />
      <TabBar only={only} />
      <main id="main" tabIndex={-1} className="outline-none min-w-0 p-4 pb-[calc(var(--rt-tabbar)+24px)] sm:p-6 sm:pb-[calc(var(--rt-tabbar)+24px)] md:p-10 md:pl-6">
        <div className="mx-auto max-w-[1180px]">
          <NavPending>{children}</NavPending>
        </div>
      </main>
      <Help />
      <Suspense>
        <Tour />
      </Suspense>
      <Spotlight />
      <Offline />
    </div>
  );
}
