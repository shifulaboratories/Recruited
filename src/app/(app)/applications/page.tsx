import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSeat } from "@/lib/auth";
import { isConnected } from "@/lib/data/connections";
import { listApplications } from "@/lib/data/applications";
import { boardByKey } from "@/lib/boards";
import { ProvenanceBar, QualifiedChip, STAGE_LABEL, StageChip, TierChip, tierTone } from "@/components/provenance";
import { Avatar, Empty, Icon, PageHeader } from "@/components/ui";
import { BlindToggle } from "@/components/blind-toggle";
import { isBlind, maskedName } from "@/lib/blind";
import { BulkBar } from "@/components/bulk-bar";
import { getMailbox } from "@/lib/data/mailbox";
import { listTemplates } from "@/lib/data/templates";
import { seesEverything } from "@/lib/team";
import { UserError } from "@/lib/data/errors";
import { listJobs } from "@/lib/data/jobs";
import { listViews, readFilters } from "@/lib/data/views";
import { ApplicantFilters, SavedViews } from "@/components/applicant-filters";


export const metadata = { title: "Applicants" };

function sourceLabel(source: string) {
  const [key, variant] = source.split(" ");
  const b = boardByKey(key);
  return b ? `${b.name}${variant ? ` · ${variant}` : ""}` : source;
}

/** Rows a page; past that, Next page walks on with the last row as the cursor. */
const PAGE = 200;

export default async function ApplicationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const { filters: f, query, options } = readFilters(params);
  // after: the last applicant of the page before; from: how many came before this page, for the count.
  const after = (params.after ?? "").slice(0, 40) || undefined;
  const from = after ? Math.max(0, Math.floor(Number(params.from) || 0)) : 0;
  const q = f.q;
  const { person, seat, userId } = await requireSeat();
  if (seat.panelId) redirect("/interviews");
  const full = seesEverything(seat.role);
  // One round of reads, side by side.
  const [{ applications, total, nextCursor }, jobs, views, connected, blind, mailbox, templateRows] = await Promise.all([
    // A stale or foreign cursor starts the list again rather than failing the page.
    listApplications(userId, { ...options, limit: PAGE, jobIds: seat.jobIds, cursor: after }).catch((e) => {
      if (after && e instanceof UserError) return listApplications(userId, { ...options, limit: PAGE, jobIds: seat.jobIds });
      throw e;
    }),
    listJobs(userId, { jobIds: seat.jobIds }),
    listViews(person.id),
    isConnected(person.id),
    isBlind(),
    full ? getMailbox(userId) : null,
    full ? listTemplates(userId) : [],
  ]);
  // Blind review shows a stand-in for each name; nothing else in a row names them.
  const rows = blind ? applications.map((a) => ({ ...a, candidate: maskedName(a.id) })) : applications;
  const canSend = full && !!mailbox?.connected;
  const templates = templateRows.map(({ id, name, kind, subject, body }) => ({ id, name, kind, subject, body }));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={`Applicants · ${total}`} title="Everyone who applied" sub="Across every role, A tier first. Proposed tiers are striped until you decide." actions={<BlindToggle on={blind} />} />
      <div className="space-y-3">
        <ApplicantFilters key={query} filters={f} jobs={jobs.map((j) => ({ id: j.id, title: j.title }))} query={query} />
        <SavedViews views={views} query={query} />
      </div>
      {applications.length === 0 && query ? (
        <p className="text-rt-muted text-[13.5px]">{q ? `Nobody matches "${q}" with these filters.` : "Nobody matches these filters."}</p>
      ) : applications.length === 0 ? (
        <Empty
          icon="people"
          illustration="people"
          title="Nobody yet"
          ask="Import the applicants from this LinkedIn export."
          connected={connected}
          action={full ? (jobs[0] ? { href: `/jobs/${jobs[0].id}?add=1#add`, label: `Add someone to ${jobs[0].title} by hand` } : { href: "/start", label: "Post your first role" }) : undefined}
        />
      ) : (
        <>
        <BulkBar canMessage={full} canSend={canSend} templates={templates} canArchive={full} />
        <ul className="card divide-y divide-rt-border overflow-hidden">
          {rows.map((a, i) => (
            <li key={a.id} className="rise flex items-center" style={{ ["--i" as string]: Math.min(i, 12) }}>
              <label className="pl-4 pr-2 py-3.5 self-stretch flex items-center cursor-pointer">
                <input type="checkbox" className="size-4" data-bulk value={a.id} aria-label={`Tick ${a.candidate}`} />
              </label>
              {/* No prefetch: a page of 200 rows would send a request per row as it scrolls into view, for nothing a click needs. */}
              <Link href={query ? `/applications/${a.id}?${query}` : `/applications/${a.id}`} prefetch={false} className="flex-1 min-w-0 group grid grid-cols-[auto_1fr_auto] md:grid-cols-[auto_minmax(0,1.4fr)_minmax(0,1fr)_170px_110px_auto] items-center gap-x-4 gap-y-2 px-4 py-3.5 hover:bg-rt-subtle/60 transition-colors">
                <Avatar name={a.candidate} tone={tierTone(a.effectiveTier)} size={32} />
                <div className="min-w-0">
                  <div className="font-medium truncate">{a.candidate}</div>
                  <div className="text-[12px] text-rt-faint truncate">
                    {a.job} · {sourceLabel(a.source)}
                  </div>
                </div>
                <div className="hidden md:block">
                  <QualifiedChip qualified={a.qualified} />
                </div>
                <div className="hidden md:block">
                  <ProvenanceBar r={a.provenance} compact />
                </div>
                <div className="hidden md:block">
                  <StageChip stage={a.stage} />
                  {a.step !== STAGE_LABEL[a.stage] && <div className="text-[11.5px] text-rt-faint truncate mt-0.5">{a.step}</div>}
                </div>
                <div className="flex items-center gap-2">
                  <TierChip tier={a.effectiveTier} proposal={a.tierIsProposal} bare />
                  <Icon name="chevron" size={14} className="text-rt-faint group-hover:text-rt-foreground transition-colors" />
                </div>
              </Link>
            </li>
          ))}
        </ul>
        {(nextCursor || after) && (
          <nav className="flex flex-wrap items-center gap-3 text-[13px]" aria-label="Pages of applicants">
            <span className="text-rt-muted tabular">
              {from + 1}–{from + applications.length} of {total}
            </span>
            <span className="flex-1" />
            {after && (
              <Link href={query ? `/applications?${query}` : "/applications"} className="btn btn-quiet">
                Back to the top
              </Link>
            )}
            {nextCursor && (
              <Link href={`/applications?${new URLSearchParams([...new URLSearchParams(query), ["after", nextCursor], ["from", String(from + applications.length)]])}`} className="btn">
                Next {Math.min(PAGE, total - from - applications.length)}
              </Link>
            )}
          </nav>
        )}
        </>
      )}
    </div>
  );
}
