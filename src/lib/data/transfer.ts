import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { UserError } from "@/lib/data/errors";
import { secret, slug } from "@/lib/ids";

/**
 * A whole workspace as one JSON file, and back again: a backup that doesn't
 * depend on the host, and the way to move from one host to another (Railway to
 * a VPS, say) without a database dump. Ported in spirit from Hired's transfer.ts.
 *
 * What it carries is decided model by model in COVERAGE, which is typed over
 * Prisma.ModelName: a new model fails the typecheck here until someone decides
 * whether a backup carries it.
 *
 * Import goes into an EMPTY workspace only (no jobs, archived or not), so it
 * can never overwrite or double anything. Every row gets a new id, which is
 * what lets the same file be restored on the instance that wrote it. Public
 * links (apply, screening, status, booking, reference and scorecard links,
 * the careers page) keep their address when it's free on this instance, so
 * links already posted on job boards keep working after a move; one that's
 * taken gets a new address, and the report counts them.
 *
 * Archived jobs and applicants are left out: archiving is how they were
 * deleted, and a backup shouldn't bring them back (invariant 9).
 */

export const EXPORT_VERSION = 1;

type Coverage = "content" | `skipped: ${string}`;

/** Every model, and whether a workspace backup carries it. */
export const COVERAGE: Record<Prisma.ModelName, Coverage> = {
  User: "skipped: accounts belong to the instance; the company details (name, about, website, careers address, retention, privacy email) travel as `company`",
  Membership: "skipped: teammates have their own accounts; invite them again on the new instance",
  Invite: "skipped: an invite is a one-time credential",
  Session: "skipped: a sign-in is a credential",
  PasswordReset: "skipped: a reset link is a credential",
  LoginChallenge: "skipped: half a sign-in is a credential",
  Connection: "skipped: a Claude connection URL is a credential; connect again",
  OAuthClient: "skipped: an app that registered to sign in; it registers again",
  OAuthCode: "skipped: a one-time sign-in code that lasts minutes",
  Mailbox: "skipped: it holds the mailbox password; connect it again in Settings",
  OffsiteBackup: "skipped: it holds the bucket's secret key; set it up again in Settings",
  RateHit: "skipped: instance housekeeping",
  SignInLink: "skipped: a sign-in link is a credential",
  Setting: "skipped: instance settings, not workspace content",
  ErrorEvent: "skipped: instance housekeeping",
  SlowQuery: "skipped: instance housekeeping",
  Job: "content",
  Listing: "content",
  Form: "content",
  Candidate: "content",
  Application: "content",
  Submission: "content",
  Answer: "content",
  Upload: "content",
  Note: "content",
  Message: "content",
  Interview: "content",
  Scorecard: "content",
  Offer: "content",
  Reference: "content",
  ScorecardLink: "content",
  StageChange: "content",
  MessageTemplate: "content",
  PushSubscription: "skipped: alerts belong to a device; turn them on again there",
  Webhook: "skipped: a webhook URL is a credential for another system; add it again in Settings",
  DemographicAnswer: "skipped: voluntary survey answers are kept apart from applicants, and a backup can be handed to an assistant row by row; demographics_report keeps the counts readable",
  ToolCall: "skipped: what one instance's Claude connections did; it names ids that a restore replaces",
  CheckIn: "content",
  FormFunnel: "content",
  PlanLine: "content",
  Approval: "content",
  Texting: "skipped: it holds the Twilio auth token; connect it again in Settings",
};

/** In the order they're written back: each row's parents come before it. */
const ORDER = [
  "PlanLine",
  "Job",
  "Listing",
  "Form",
  "Candidate",
  "Application",
  "Submission",
  "Answer",
  "Upload",
  "Note",
  "Interview",
  "Scorecard",
  "ScorecardLink",
  "Message",
  "Offer",
  "Reference",
  "StageChange",
  "MessageTemplate",
  "CheckIn",
  "FormFunnel",
  "Approval",
] as const satisfies readonly Prisma.ModelName[];
type Model = (typeof ORDER)[number];

/** Which fields point at which model, for remapping ids on import. */
const REFS: Partial<Record<Model, Record<string, Model>>> = {
  Job: { planLineId: "PlanLine" },
  Listing: { jobId: "Job" },
  Form: { jobId: "Job" },
  Application: { jobId: "Job", candidateId: "Candidate", listingId: "Listing" },
  Submission: { formId: "Form", applicationId: "Application", candidateId: "Candidate" },
  Answer: { submissionId: "Submission" },
  Upload: { answerId: "Answer" },
  Note: { applicationId: "Application" },
  Message: { applicationId: "Application", interviewId: "Interview" },
  Interview: { applicationId: "Application" },
  Scorecard: { interviewId: "Interview" },
  ScorecardLink: { interviewId: "Interview", scorecardId: "Scorecard" },
  Offer: { applicationId: "Application" },
  Reference: { applicationId: "Application" },
  StageChange: { applicationId: "Application" },
  CheckIn: { applicationId: "Application" },
  FormFunnel: { formId: "Form" },
  Approval: { jobId: "Job", offerId: "Offer", planLineId: "PlanLine" },
};

/** Public addresses kept when free on this instance, and how to make a new one when not. */
const PUBLIC: Partial<Record<Model, Record<string, () => string>>> = {
  Listing: { slug: () => slug() },
  Form: { slug: () => slug() },
  Application: { screenToken: () => secret("scr"), shareSlug: () => slug(12) },
  Interview: { bookToken: () => secret("book") },
  Reference: { token: () => secret("ref") },
  ScorecardLink: { token: () => secret("score") },
  Offer: { token: () => secret("ofr") },
};

const COMPANY = ["companyName", "companyAbout", "companyWebsite", "careersSlug", "retentionMonths", "privacyEmail"] as const;

function delegate(model: Model) {
  const key = (model[0].toLowerCase() + model.slice(1)) as Uncapitalize<Model>;
  return db[key] as unknown as {
    findMany(args: unknown): Promise<Record<string, unknown>[]>;
    count(args: unknown): Promise<number>;
    createMany(args: unknown): Promise<unknown>;
    findFirst(args: unknown): Promise<unknown>;
  };
}

function fields(model: Model) {
  const m = Prisma.dmmf.datamodel.models.find((x) => x.name === model);
  if (!m) throw new Error(`no model ${model}`);
  return m.fields.filter((f) => f.kind === "scalar" || f.kind === "enum");
}

/** What each model's rows are filtered by, so archived jobs and applicants and everything under them stay out. */
function live(model: Model, userId: string): Record<string, unknown> {
  const job = { archivedAt: null };
  const application = { archivedAt: null, job };
  switch (model) {
    case "Job":
      return { userId, archivedAt: null };
    case "Listing":
    case "Form":
      return { userId, job };
    case "Candidate":
    case "MessageTemplate":
    case "PlanLine":
      return { userId };
    case "FormFunnel":
      // Counts for an archived job's forms are left behind on import: their form isn't in the file.
      return { userId };
    case "Application":
      return { userId, ...application };
    case "Submission":
    case "Note":
    case "Message":
    case "Interview":
    case "Offer":
    case "Reference":
    case "StageChange":
    case "CheckIn":
      return { userId, application };
    case "Approval":
      // A request about an archived job or applicant went with it.
      return { userId, AND: [{ OR: [{ jobId: null }, { job }] }, { OR: [{ offerId: null }, { offer: { application } }] }] };
    case "Answer":
      return { userId, submission: { application } };
    case "Upload":
      return { userId, answer: { submission: { application } } };
    case "Scorecard":
    case "ScorecardLink":
      return { userId, interview: { application } };
  }
}

export type WorkspaceExport = {
  format: "recruited-workspace";
  version: number;
  exportedAt: string;
  company: Record<string, unknown>;
  excluded: string[];
  counts: Record<string, number>;
  data: Record<string, Record<string, unknown>[]>;
};

function excludedList() {
  return Object.entries(COVERAGE)
    .filter(([, c]) => c !== "content")
    .map(([m, c]) => `${m}: ${c.replace(/^skipped: /, "")}`);
}

/**
 * The workspace as one document. withFiles false leaves uploaded files' bytes
 * out (their names and sizes stay), which keeps it small enough to hand to an
 * assistant; the download in Settings always carries them.
 */
export async function exportWorkspace(userId: string, opts: { withFiles?: boolean } = {}): Promise<WorkspaceExport> {
  const owner = await db.user.findUnique({ where: { id: userId } });
  if (!owner) throw new UserError("No such workspace.");
  const data: Record<string, Record<string, unknown>[]> = {};
  const counts: Record<string, number> = {};
  for (const model of ORDER) {
    const select = Object.fromEntries(
      fields(model)
        .filter((f) => f.name !== "userId" && !(model === "Upload" && f.name === "data" && !opts.withFiles))
        .map((f) => [f.name, true]),
    );
    const rows = await delegate(model).findMany({ where: live(model, userId), select, orderBy: { id: "asc" } });
    data[model] = rows.map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Uint8Array ? Buffer.from(v).toString("base64") : v])),
    );
    counts[model] = rows.length;
  }
  return {
    format: "recruited-workspace",
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    company: Object.fromEntries(COMPANY.map((k) => [k, owner[k]])),
    excluded: [
      ...excludedList(),
      "archived jobs and applicants, and everything under them",
      "interview panels' teammate links (memberIds): teammates aren't carried",
      ...(opts.withFiles ? [] : ["uploaded files' bytes: download the backup from Settings, Advanced, for those"]),
    ],
    counts,
    data,
  };
}

export type ImportReport = {
  dryRun: boolean;
  created: Record<string, number>;
  /** Public links that were taken on this instance and got a new address. */
  newAddresses: number;
  /** Uploads in the file without their bytes (an export made without files); they are left out. */
  filesMissing: number;
  company: "set" | "kept yours";
};

function revive(model: Model, row: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const f of fields(model)) {
    if (f.name === "userId" || !(f.name in row)) continue;
    let v = row[f.name];
    if (v !== null && v !== undefined) {
      // Prisma 7's runtime model description no longer says which fields are lists, so the value does.
      if (f.type === "DateTime") v = Array.isArray(v) ? v.map((d) => new Date(d as string)) : new Date(v as string);
      else if (f.type === "Bytes") v = Buffer.from(v as string, "base64");
    }
    out[f.name] = v;
  }
  return out;
}

/**
 * Write an export back into this workspace, which must have no jobs. dryRun
 * checks the file and counts what would be written, and writes nothing.
 */
export async function importWorkspace(userId: string, doc: unknown, opts: { dryRun?: boolean } = {}): Promise<ImportReport> {
  const d = doc as Partial<WorkspaceExport> | null;
  if (!d || typeof d !== "object" || d.format !== "recruited-workspace" || typeof d.data !== "object" || !d.data)
    throw new UserError("That isn't a Recruited workspace export.");
  if (d.version !== EXPORT_VERSION) throw new UserError(`That file is format version ${d.version}; this instance reads version ${EXPORT_VERSION}. Update whichever is older.`);
  const existing = await db.job.count({ where: { userId } });
  if (existing > 0)
    throw new UserError(`This workspace already has ${existing} job${existing === 1 ? "" : "s"}. A backup goes into an empty workspace only, so nothing is overwritten or doubled. Wipe the sample first if that's what's here.`);

  const ids: Record<string, Map<string, string>> = {};
  const rows: Record<string, Record<string, unknown>[]> = {};
  let newAddresses = 0;
  let filesMissing = 0;
  for (const model of ORDER) {
    ids[model] = new Map();
    const input = Array.isArray(d.data[model]) ? (d.data[model] as Record<string, unknown>[]) : [];
    for (const row of input) if (typeof row?.id === "string") ids[model].set(row.id, randomUUID());
  }
  for (const model of ORDER) {
    const input = Array.isArray(d.data[model]) ? (d.data[model] as Record<string, unknown>[]) : [];
    rows[model] = [];
    for (const raw of input) {
      if (typeof raw?.id !== "string") continue;
      if (model === "Upload" && typeof raw.data !== "string") {
        filesMissing++;
        continue;
      }
      const row = revive(model, raw);
      row.id = ids[model].get(raw.id);
      row.userId = userId;
      let orphan = false;
      for (const [field, target] of Object.entries(REFS[model] ?? {})) {
        const old = row[field];
        if (old === null || old === undefined) continue;
        const mapped = ids[target].get(String(old));
        if (mapped) row[field] = mapped;
        else if (field === "listingId" || field === "scorecardId" || field === "interviewId" || field === "planLineId") row[field] = null;
        else orphan = true;
      }
      if (orphan) continue;
      if (model === "Interview") row.memberIds = [];
      // Which teammate filed a scorecard is an account, which doesn't travel; the name on it stays.
      if (model === "Scorecard") row.memberId = null;
      // A note's author and mentions are teammates' accounts, which don't travel.
      if (model === "Note") {
        row.authorId = null;
        row.mentions = [];
      }
      // A request id only dedupes a post on the instance that took it.
      if (model === "Application" || model === "Submission") row.requestId = null;
      // Who referred them is a teammate's account, which doesn't travel either.
      if (model === "Application") row.referredById = null;
      for (const [field, make] of Object.entries(PUBLIC[model] ?? {})) {
        const v = row[field];
        if (typeof v !== "string" || !v) continue;
        if (await delegate(model).findFirst({ where: { [field]: v }, select: { id: true } })) {
          row[field] = make();
          newAddresses++;
        }
      }
      rows[model].push(row);
    }
  }
  // Uploads whose answer was dropped can't be placed; neither can anything whose parent is missing (handled above).
  const created = Object.fromEntries(ORDER.map((m) => [m, rows[m].length]));

  const company: Record<string, unknown> = {};
  const owner = await db.user.findUnique({ where: { id: userId } });
  const blank = !owner?.companyName;
  if (blank && d.company && typeof d.company === "object") {
    for (const k of COMPANY) {
      const v = (d.company as Record<string, unknown>)[k];
      if (v === undefined || v === null) continue;
      if (k === "careersSlug") {
        const taken = await db.user.findFirst({ where: { careersSlug: String(v), NOT: { id: userId } }, select: { id: true } });
        if (taken) {
          newAddresses++;
          continue;
        }
      }
      if (k === "retentionMonths" ? Number.isInteger(v) : typeof v === "string") company[k] = v;
    }
  }

  if (!opts.dryRun) {
    await db.$transaction(
      async (tx) => {
        for (const model of ORDER) {
          if (!rows[model].length) continue;
          const key = (model[0].toLowerCase() + model.slice(1)) as Uncapitalize<Model>;
          const t = tx[key] as unknown as { createMany(args: unknown): Promise<unknown> };
          // Uploads one at a time keeps a single statement under Postgres's message size.
          if (model === "Upload") for (const r of rows[model]) await t.createMany({ data: [r] });
          // Templates aren't under a job, so an empty workspace may already have some; a name it has keeps its own words.
          else if (model === "MessageTemplate") await t.createMany({ data: rows[model], skipDuplicates: true });
          else for (let i = 0; i < rows[model].length; i += 500) await t.createMany({ data: rows[model].slice(i, i + 500) });
        }
        if (Object.keys(company).length) await tx.user.update({ where: { id: userId }, data: company });
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
  }
  return { dryRun: !!opts.dryRun, created, newAddresses, filesMissing, company: Object.keys(company).length ? "set" : "kept yours" };
}
