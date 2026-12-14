import Link from "next/link";
import type { TeamRole } from "@prisma/client";
import { ROLE_FOR_YOU, ROLE_LABEL } from "@/lib/team";
import { dismissChecklistAction } from "@/server/actions";

/**
 * What an invited teammate sees first: what their role can do, and their own
 * Connect Claude step, which ticks itself once their Claude uses the URL.
 * Hidden for good with Hide, like the owner's checklist.
 */
export function WelcomeCard({ role, connected, company }: { role: Exclude<TeamRole, "OWNER">; connected: boolean; company: string }) {
  return (
    <section className="card rise p-5 space-y-3" aria-labelledby="welcome">
      <div className="flex items-baseline gap-3">
        <h2 id="welcome" className="h-section">
          You&apos;re a {ROLE_LABEL[role].toLowerCase()}
          {company ? ` at ${company}` : ""}
        </h2>
        <div className="flex-1" />
        <form action={dismissChecklistAction.bind(null, true)}>
          <button className="btn btn-quiet text-xs">Hide</button>
        </form>
      </div>
      <p className="text-rt-muted">{ROLE_FOR_YOU[role]}</p>
      <div className="flex flex-wrap items-start gap-3 border-t border-rt-border pt-3">
        <span aria-hidden className={`mt-0.5 ${connected ? "text-rt-success" : "text-rt-faint"}`}>
          {connected ? "●" : "○"}
        </span>
        <span className="flex-1 min-w-[200px]">
          <span className={`block text-[13.5px] font-medium ${connected ? "line-through text-rt-muted" : ""}`}>
            Connect your own Claude
            {connected && <span className="sr-only"> (done)</span>}
          </span>
          {!connected && (
            <span className="block text-[12.5px] text-rt-muted">
              Your private link lets Claude act as you, with your role, so it sees exactly what you see here. This ticks itself once Claude uses it.
            </span>
          )}
        </span>
        {!connected && (
          <Link href="/settings?tab=claude" className="btn btn-primary text-xs">
            Get your link
          </Link>
        )}
      </div>
    </section>
  );
}
