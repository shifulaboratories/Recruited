import type { JobStatus, ListingStatus, Stage, Tier, User } from "@prisma/client";
import * as jobs from "@/lib/data/jobs";
import * as listings from "@/lib/data/listings";
import * as forms from "@/lib/data/forms";
import * as demographics from "@/lib/data/demographics";
import { LANGUAGES } from "@/lib/apply-i18n";
import * as applications from "@/lib/data/applications";
import * as uploads from "@/lib/data/uploads";
import * as messages from "@/lib/data/messages";
import * as mailbox from "@/lib/data/mailbox";
import * as privacy from "@/lib/data/privacy";
import * as imports from "@/lib/data/imports";
import * as interviews from "@/lib/data/interviews";
import * as probes from "@/lib/data/probes";
import * as references from "@/lib/data/references";
import * as share from "@/lib/data/share";
import * as brief from "@/lib/data/brief";
import * as closeout from "@/lib/data/closeout";
import * as sample from "@/lib/data/sample";
import * as users from "@/lib/data/users";
import * as settings from "@/lib/data/settings";
import * as signIn from "@/lib/data/sign-in";
import * as system from "@/lib/data/system";
import * as team from "@/lib/data/team";
import * as transfer from "@/lib/data/transfer";
import * as offsite from "@/lib/data/offsite";
import * as reports from "@/lib/data/reports";
import * as starters from "@/lib/data/starters";
import * as templates from "@/lib/data/templates";
import * as timeline from "@/lib/data/timeline";
import * as briefMail from "@/lib/data/brief-mail";
import * as notifyData from "@/lib/data/notify";
import * as replies from "@/lib/data/replies";
import * as approvals from "@/lib/data/approvals";
import * as checkins from "@/lib/data/checkins";
import * as funnel from "@/lib/data/funnel";
import * as plan from "@/lib/data/plan";
import * as texting from "@/lib/data/texting";
import { DEBRIEF_CALLS } from "@/lib/scorecards";
import { payTransparencyWarning } from "@/lib/pay";
import { STARTERS } from "@/lib/starters";
import { UserError } from "@/lib/data/errors";
import { careersPath } from "@/lib/data/public";
import { statusPath } from "@/lib/applicant-status";
import { BOARDS, BOARD_KEYS, boardByKey } from "@/lib/boards";
import { QUESTION_TYPES } from "@/lib/forms";
import { BULK_KINDS, BULK_PLACEHOLDERS, MESSAGE_KINDS, TEMPLATE_KINDS } from "@/lib/messages";
import { SECURITY } from "@/lib/smtp";
import { IMPORT_FIELDS, type ImportField } from "@/lib/csv";
import { MEMBER_ROLES, ROLE_SUMMARY, seesEverything } from "@/lib/team";
import { INTERVIEW_FORMATS, OFFER_STATUSES, PAY_PERIODS, RECOMMENDATIONS } from "@/lib/scorecards";

/**
 * Every tool and prompt, in one array each. The description IS the interface:
 * it says when to reach for the tool, what comes back, and what it overwrites.
 *
 * Every handler receives ctx.userId, the workspace the connection's person
 * sits in, and passes it as the first argument of every data call, so a
 * connection can only reach its own workspace. ctx.seat says what the person's
 * role reaches; the handler hides and refuses tools the role doesn't get and
 * checks every job_id, application_id, interview_id and upload_id against the
 * seat before a tool runs (src/lib/data/team.ts). Lists filter by the seat here.
 */

type Json = Record<string, unknown>;

/** userId and user are the workspace (its owner's account); person is who connected; seat is their role. */
export type McpContext = { userId: string; user: User; person: User; seat: team.Seat; baseUrl: string };

export type McpTool = {
  name: string;
  title: string;
  description: string;
  inputSchema: Json;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
  handler: (args: Json, ctx: McpContext) => Promise<unknown>;
};

// ---------------------------------------------------------------------------
// Schema helpers
// ---------------------------------------------------------------------------

const str = (description: string, extra: Json = {}) => ({ type: "string", description, ...extra });
const num = (description: string, extra: Json = {}) => ({ type: "number", description, ...extra });
const bool = (description: string) => ({ type: "boolean", description });
const oneOf = (values: readonly string[], description: string) => ({ type: "string", enum: values, description });
const object = (properties: Json, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const ADD = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const SET = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const REPLACE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };
/** Leaves the building: an email that can't be recalled. */
const SEND = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

function s(args: Json, key: string): string | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new UserError(`${key} must be text.`);
  return v;
}
function need(args: Json, key: string): string {
  const v = s(args, key);
  if (!v?.trim()) throw new UserError(`${key} is required.`);
  return v;
}
function list(args: Json, key: string): string[] | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new UserError(`${key} must be a list of ids.`);
  return v as string[];
}
/** Whether a name given for an interviewer is the connected person's own. */
function sameName(given: string, person: { name: string; email: string }) {
  const g = given.trim().toLowerCase();
  return !!g && (g === person.name.trim().toLowerCase() || g === person.email.trim().toLowerCase() || g === person.name.trim().split(/\s+/)[0]?.toLowerCase());
}

function n(args: Json, key: string): number | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  const x = Number(v);
  if (!Number.isFinite(x)) throw new UserError(`${key} must be a number.`);
  return x;
}

const STAGE_VALUES = ["NEW", "SCREEN", "INTERVIEW", "OFFER", "HIRED", "REJECTED"] as const;
const LISTING_STATUS = ["DRAFT", "LIVE", "PAUSED", "CLOSED"] as const;
const JOB_STATUS = ["DRAFT", "OPEN", "CLOSED"] as const;
const TIER_VALUES = ["A", "B", "C"] as const;

/** The default meaning of a tier, used when a job has no rubric of its own. */
const TIER_MEANING =
  "A: meets every must-have and the answers show they've done this work; worth a call this week. " +
  "B: plausible, but evidence is thin or one thing is missing; call if the A's run out. " +
  "C: misses a must-have, or nothing in the application speaks to the job.";

const QUESTION_SCHEMA = {
  type: "array",
  description:
    "The questions, in order. Name and email are asked on every application form already; don't add them. Each: " +
    "{ id: lowercase_with_underscores, label, type, required?, help?, options? (choice types), knockout?, maxWords? }. " +
    "knockout marks a must-have: { accept: [answers that pass] } for yes_no and single_choice, { min, max } for number. " +
    "Missing a knockout marks the applicant as not meeting the must-haves; it never rejects them automatically. " +
    "short_text and long_text answers are recorded for provenance (typed, pasted, likely AI), so ask open questions in those types. " +
    "file takes one attachment up to 10 MB; accept is image, pdf or image_or_pdf (default). Use it for a work-setup photo, a speed-test or typing-test screenshot, a portfolio PDF; say in help exactly what the picture should show. " +
    "task is a work sample: brief (markdown, the scenario and what to hand in, with every fact they need) and minutes (how long it should take, shown to them); the answer is written and recorded like long_text. " +
    "video is a short answer on camera, recorded in the browser (or a file they attach), up to maxSeconds (15 to 300, default 90). Use it for a hello or a spoken-English check, and make it optional unless speaking is the job. " +
    "points gives answers to yes_no, choice and number questions a score toward a starting rank: [{ answer, points }] per option for yes_no and choice (multi_choice adds up), [{ min, max, points }] bands for number. Only from the person's rubric; ask what each answer is worth rather than invent it. Points are a starting order, never a verdict.",
  items: {
    type: "object",
    properties: {
      id: { type: "string" },
      label: { type: "string" },
      type: { type: "string", enum: QUESTION_TYPES },
      required: { type: "boolean" },
      help: { type: "string" },
      options: { type: "array", items: { type: "string" } },
      knockout: { type: "object", properties: { accept: { type: "array", items: { type: "string" } }, min: { type: "number" }, max: { type: "number" } } },
      maxWords: { type: "number" },
      accept: { type: "string", enum: ["image", "pdf", "image_or_pdf"] },
      brief: { type: "string", description: "task only: the scenario, markdown." },
      minutes: { type: "number", description: "task only: how long it should take." },
      maxSeconds: { type: "number", description: "video only: the recording limit in seconds." },
      points: {
        type: "array",
        description: "yes_no, choice and number only: what each answer is worth toward a starting rank.",
        items: { type: "object", properties: { answer: { type: "string" }, min: { type: "number" }, max: { type: "number" }, points: { type: "number" } }, required: ["points"] },
      },
    },
    required: ["id", "label", "type"],
  },
};

const JOB_FIELDS = {
  title: str("The job title as a person would search for it: 'Operations Virtual Assistant', not 'Ops Ninja'."),
  team: str("Team or department."),
  location: str("City and country, or the regions a remote hire may live in."),
  workplace: oneOf(jobs.WORKPLACES, "remote, hybrid or onsite."),
  employment_type: oneOf(jobs.EMPLOYMENT_TYPES, "Employment type."),
  salary_min: num("Bottom of the pay range, a whole number in salary_currency."),
  salary_max: num("Top of the pay range."),
  salary_currency: str("ISO code: USD, PHP, EUR…"),
  salary_period: oneOf(jobs.SALARY_PERIODS, "What the range is per: hour, month or year."),
  description: str(
    "Markdown: headings, bullets, **bold**, links. The canonical description every listing is adapted from: what they'll do, what they need, pay and how you work.",
  ),
  rubric: str(
    "What makes an A, B or C applicant for this role, in the person's own words: 'A has run a support inbox solo and writes clear, warm replies'. rank_applicants follows it. Ask for it rather than inventing one.",
  ),
  evergreen: bool("Always hiring (a support pool, a role you fill again and again): a hire doesn't fill it, and its hire handoff doesn't ask to close it or tell the others. Only when the person says so."),
  demographics_survey: bool("Offer applicants the voluntary demographics survey (US EEO categories) on their status page after they apply. For US roles, and only when the person asks; answers are only ever counted, in demographics_report."),
  after_apply: str(
    "What happens after someone applies, one step per line, up to six: 'We reply within three working days', 'A 30-minute written task', 'A call with the founder'. Shown on the thank-you screen. Only steps the person has told you; ask rather than invent a timeline.",
  ),
  interview_kits: {
    type: "array",
    description:
      "Interview kits: for each round, the questions every interviewer asks and what a strong answer has in it. Shown beside the scorecard in the app, on interviewers' scorecard links and in get_application, so the panel asks the same things. " +
      "REPLACES the job's kits: read get_job's kits first and send them all back. Round 1 is the first conversation. Write from what the person says matters; derive questions from the rubric and must-haves, and ask before adding a bar they didn't set.",
    items: {
      type: "object",
      properties: {
        round: { type: "number", description: "Which round: 1, 2, 3." },
        title: { type: "string", description: "What the round is: 'screening call', 'work sample review'." },
        questions: {
          type: "array",
          items: { type: "object", properties: { question: { type: "string" }, listen_for: { type: "string", description: "What a strong answer has in it." } }, required: ["question"] },
        },
      },
      required: ["round", "questions"],
    },
  },
  plan_line_id: str("The hiring-plan line this job fills (hiring_plan). A job opened from a line the owner signed off doesn't ask for sign-off again."),
};

function jobInput(args: Json): jobs.JobInput {
  return {
    title: s(args, "title"),
    team: s(args, "team"),
    location: s(args, "location"),
    workplace: s(args, "workplace"),
    employmentType: s(args, "employment_type"),
    salaryMin: n(args, "salary_min"),
    salaryMax: n(args, "salary_max"),
    salaryCurrency: s(args, "salary_currency"),
    salaryPeriod: s(args, "salary_period"),
    description: s(args, "description"),
    rubric: s(args, "rubric"),
    afterApply: s(args, "after_apply"),
    status: s(args, "status") as JobStatus | undefined,
    evergreen: typeof args.evergreen === "boolean" ? args.evergreen : undefined,
    demographicsSurvey: typeof args.demographics_survey === "boolean" ? args.demographics_survey : undefined,
    kits: Array.isArray(args.interview_kits)
      ? (args.interview_kits as Json[]).map((k) => ({
          round: k.round,
          title: k.title ?? "",
          questions: Array.isArray(k.questions) ? (k.questions as Json[]).map((q) => ({ question: q.question, listenFor: q.listen_for ?? q.listenFor ?? "" })) : k.questions,
        }))
      : args.interview_kits === undefined
        ? undefined
        : args.interview_kits,
    planLineId: s(args, "plan_line_id"),
  };
}

/** Who is asking, for the owner's sign-off (approvals.ts). Always from the connection, never from arguments. */
function actorOf(ctx: McpContext): approvals.Actor {
  return { personId: ctx.person.id, owner: ctx.seat.role === "OWNER", name: ctx.person.name || ctx.person.email };
}

/** A tool's answer when something waits for the owner. */
function waiting(kind: approvals.ApprovalKind, a: { id: string } | null) {
  return a ? { pendingApproval: { id: a.id, note: approvals.waitingSentence(kind) } } : {};
}

function withUrls(ctx: McpContext, l: { slug: string }) {
  return `${ctx.baseUrl}${listings.applyPath(l.slug)}`;
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

export const TOOLS: McpTool[] = [
  {
    name: "get_board_guide",
    title: "Board guide",
    description:
      "How to write a listing for a specific job board: field order, length limits, how pay is stated, what gets a listing rejected, what makes it do well, and where the apply link goes. " +
      "Call this BEFORE writing a listing for a board, every time; the rules differ more than you'd expect (OnlineJobs.ph wants pay out of the description, Upwork forbids external apply links). " +
      `Boards: ${BOARD_KEYS.join(", ")}. Leave board out to list them all with a one-line summary.`,
    inputSchema: object({ board: oneOf(BOARD_KEYS, "The board to read. Leave out for the list.") }),
    annotations: READ,
    handler: async (args) => {
      const key = s(args, "board");
      if (!key) return { boards: BOARDS.map((b) => ({ board: b.key, name: b.name, format: b.format, audience: b.audience })) };
      const b = boardByKey(key);
      if (!b) throw new UserError(`board is one of ${BOARD_KEYS.join(", ")}.`);
      return b;
    },
  },
  {
    name: "list_jobs",
    title: "List jobs",
    description:
      "Every role in this workspace with its status, listings and how many applicants sit in each stage. Start here when the person mentions a role by name, to get its id.",
    inputSchema: object({ status: oneOf(JOB_STATUS, "Only jobs in this status.") }),
    annotations: READ,
    handler: async (args, ctx) =>
      (await jobs.listJobs(ctx.userId, { status: s(args, "status") as JobStatus | undefined, jobIds: ctx.seat.jobIds })).map((j) => ({
        id: j.id,
        title: j.title,
        status: j.status,
        pay: jobs.formatPay(j),
        applicants: j.applicants,
        stages: j.stages,
        listings: j.listings.map((l) => `${l.board} ${l.variant} (${l.status.toLowerCase()})`),
      })),
  },
  {
    name: "get_job",
    title: "Get a job",
    description:
      "One role whole: the description, pay, every listing with its apply link, its application and screening forms with their questions, applicants per stage, and steps: the job's pipeline in order, each with its id, name, the fixed stage it sits in and how many applicants are on it. Read this before update_job or before writing listings for it.",
    inputSchema: object({ job_id: str("The job's id, from list_jobs.") }, ["job_id"]),
    annotations: READ,
    handler: async (args, ctx) => {
      const j = await jobs.getJob(ctx.userId, need(args, "job_id"));
      return {
        ...j,
        pay: jobs.formatPay(j),
        listings: j.listings.map((l) => ({ id: l.id, board: l.board, variant: l.variant, title: l.title, status: l.status, applyUrl: withUrls(ctx, l), externalUrl: l.externalUrl, spend: l.spendCents / 100 })),
        forms: j.forms.map((f) => ({ id: f.id, kind: f.kind, name: f.name, questions: f.questions })),
      };
    },
  },
  {
    name: "create_job",
    title: "Create a job",
    description:
      "Open a new role. Write a full markdown description from what the person told you; ask for anything you'd otherwise have to invent (pay, hours, must-haves). " +
      "Starts as DRAFT. Next steps are usually set_application_form, then create_listing once per board. " +
      `starter begins from a ready role instead (${STARTERS.map((s) => `${s.key}: ${s.name}`).join("; ")}): it also writes the description, what makes an A, a short application form with no must-haves marked, and draft listings for the careers page and the usual boards, in one step. ` +
      "Anything you pass wins over the starter's. A starter's description says pay and hours are to be set: ask the person for them and set them with update_job, and ask which questions are must-haves, before anything goes live. " +
      "copy_from duplicates one of the workspace's own jobs instead, for a second opening of a role they've hired for: its fields, rubric, stages, kits, forms and listings come across, the listings as drafts with new apply links, and no applicants. Fields you pass win; the title defaults to the original's with (copy). " +
      "When the owner has approvals on and you're connected as a teammate, status OPEN waits for the owner's sign-off: the job is saved as a draft and pendingApproval says so; tell the person it's with the owner. " +
      "payWarning, when present, says the job's location likely requires a pay range in postings and none is set: ask the person for the range.",
    inputSchema: object(
      {
        ...JOB_FIELDS,
        status: oneOf(JOB_STATUS, "DRAFT unless they say it's open."),
        starter: oneOf(STARTERS.map((s) => s.key), "Begin from this starter. title becomes optional."),
        copy_from: str("Duplicate this job (its id, from list_jobs). title becomes optional. Not with starter."),
      },
      [],
    ),
    annotations: ADD,
    handler: async (args, ctx) => {
      const input = jobInput(args);
      const key = s(args, "starter");
      const source = s(args, "copy_from");
      if (source) {
        if (key) throw new UserError("Give starter or copy_from, not both.");
        const made = await jobs.duplicateJob(ctx.userId, source, { ...input, status: undefined });
        return {
          id: made.job.id,
          title: made.job.title,
          status: made.job.status,
          copiedFrom: made.from,
          forms: made.forms,
          listings: made.listings,
          next: "The copy and its listings are drafts. Check pay and dates with the person, then update_job status OPEN and update_listing to put a listing live.",
        };
      }
      if (key) {
        const made = await starters.createFromStarter(ctx.userId, key, { ...input, title: s(args, "title") });
        return {
          id: made.job.id,
          title: made.job.title,
          status: made.job.status,
          questions: made.questions,
          listings: made.listings,
          next:
            input.salaryMin == null && input.salaryMax == null
              ? "Ask for pay, hours and which questions are must-haves; then update_job and update_form, and update_listing to put a listing live."
              : "Pay is set. Ask for hours and which questions are must-haves; then update_form, and update_listing to put a listing live.",
        };
      }
      const j = await jobs.createJob(ctx.userId, { ...input, title: need(args, "title") }, actorOf(ctx));
      const pay = payTransparencyWarning(j);
      return { id: j.id, title: j.title, status: j.status, ...waiting("JOB", j.pendingApproval), ...(pay ? { payWarning: pay } : {}), next: "set_application_form, then create_listing for each board" };
    },
  },
  {
    name: "update_job",
    title: "Update a job",
    description:
      "Change a role's fields. Only the fields you send change; description is replaced whole, so read it with get_job, edit, and send it back complete. " +
      "status OPEN makes its listings' apply pages accept applications; CLOSED stops them. " +
      "stages gives the job its own pipeline steps, like 'Phone screen' and 'Trial task', each inside one of the six fixed stages (NEW, SCREEN, INTERVIEW, OFFER, HIRED, REJECTED). " +
      "It REPLACES the job's steps: read get_job's steps first and send every one back with its id, or applicants on a step you leave out drop to the first step of its stage. " +
      "A stage you give no step keeps its usual name; an empty list goes back to the six. Applicants never change stage because of this. " +
      "When the owner has approvals on and you're connected as a teammate, status OPEN waits for the owner's sign-off; the other changes save, and pendingApproval says so. " +
      "payWarning, when present, says the job's location likely requires a pay range in postings and none is set.",
    inputSchema: object(
      {
        job_id: str("The job's id."),
        ...JOB_FIELDS,
        status: oneOf(JOB_STATUS, "DRAFT, OPEN or CLOSED."),
        stages: {
          type: "array",
          description: "The job's own steps, in order, at most 15. Replaces the list.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Keep a step's id from get_job when renaming it, so its applicants stay on it. Leave out for a new step." },
              label: { type: "string", description: "What the team calls it, under 40 characters." },
              stage: { type: "string", enum: [...STAGE_VALUES], description: "Which fixed stage it sits in. That's what the applicant's status page and the reports read." },
            },
            required: ["label", "stage"],
          },
        },
      },
      ["job_id"],
    ),
    annotations: SET,
    handler: async (args, ctx) => {
      const id = need(args, "job_id");
      const input = jobInput(args);
      const j = Object.values(input).some((v) => v !== undefined) || args.stages === undefined ? await jobs.updateJob(ctx.userId, id, input, actorOf(ctx)) : { ...(await jobs.requireJob(ctx.userId, id)), pendingApproval: null };
      const pay = payTransparencyWarning(j);
      const out: Json = { id: j.id, title: j.title, status: j.status, pay: jobs.formatPay(j), ...waiting("JOB", j.pendingApproval), ...(pay ? { payWarning: pay } : {}) };
      if (args.stages !== undefined) {
        if (!Array.isArray(args.stages)) throw new UserError("stages is a list of { label, stage }.");
        out.steps = await jobs.setJobSteps(ctx.userId, id, args.stages as { id?: string; label: string; stage: string }[]);
      }
      return out;
    },
  },
  {
    name: "hiring_plan",
    title: "Read or change the hiring plan",
    description:
      "The roles the team means to hire this year, each with a quarter, target start, budget, headcount and where it stands: PLANNED, WAITING_FOR_APPROVAL, DECLINED, OPEN (its job is open), FILLED (hires reached the headcount) or DROPPED. Also returns requests waiting for the owner's sign-off. " +
      "Reach for it for 'what are we hiring for next quarter', 'add a support lead for Q2', or before opening a role that was planned. " +
      "With lines it adds or changes lines: a line with id changes only what you send; one without id is added. status DROPPED takes a line out of the plan; delete true removes it for good. " +
      "To open a planned role, create_job with plan_line_id. Write the budget and dates the person gives; never invent them. While approvals are on, a teammate's new line waits for the owner.",
    inputSchema: object({
      lines: {
        type: "array",
        description: "Lines to add or change, up to 50.",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "A line's id, to change it. Leave out to add one." },
            title: { type: "string", description: "The role, as a job title." },
            team: { type: "string" },
            quarter: { type: "string", description: "When, as the person says it: '2027-Q1'." },
            target_start: { type: "string", description: "ISO date the hire should start." },
            budget: { type: "number", description: "The most the hire may cost per period, a whole number." },
            currency: { type: "string", description: "ISO code, e.g. USD, PHP." },
            period: { type: "string", enum: ["hour", "month", "year"] },
            headcount: { type: "number", description: "How many people, default 1." },
            notes: { type: "string" },
            status: { type: "string", enum: ["PLANNED", "DROPPED"] },
            delete: { type: "boolean", description: "true with id removes the line for good." },
          },
        },
      },
    }),
    annotations: SET,
    handler: async (args, ctx) => {
      let saved: Json = {};
      if (args.lines !== undefined) {
        if (!Array.isArray(args.lines)) throw new UserError("lines is a list.");
        const rows = args.lines as Json[];
        const removals = rows.filter((l) => l.delete === true);
        for (const r of removals) await plan.deletePlanLine(ctx.userId, need(r, "id"));
        const edits = rows.filter((l) => l.delete !== true);
        if (edits.length)
          saved = await plan.savePlanLines(
            ctx.userId,
            edits.map((l) => ({
              id: s(l, "id"),
              title: s(l, "title"),
              team: s(l, "team"),
              quarter: s(l, "quarter"),
              targetStart: typeof l.target_start === "string" ? l.target_start : undefined,
              budget: l.budget === null ? null : n(l, "budget"),
              currency: s(l, "currency"),
              period: s(l, "period"),
              headcount: n(l, "headcount"),
              notes: s(l, "notes"),
              status: s(l, "status"),
            })),
            actorOf(ctx),
          );
        if (removals.length) saved.deleted = removals.length;
      }
      const [lines, waitingFor] = await Promise.all([plan.hiringPlan(ctx.userId), approvals.listApprovals(ctx.userId, { status: "PENDING" })]);
      return { ...saved, approvals: await approvals.approvalsOn(ctx.userId), lines, waitingForApproval: waitingFor };
    },
  },
  {
    name: "decide_approval",
    title: "Approve or decline a request",
    description:
      "The owner answers a teammate's request for sign-off: opening a job, extending an offer, or a hiring-plan line. A yes applies it (the job opens, the offer is marked extended, the line joins the plan); a no leaves it as it was. Either way the reason is kept. " +
      "Only when the owner says which and why: read them the request first (hiring_plan or daily_brief lists what's waiting). Never decide on their behalf. Without approval_id it lists requests, pending first.",
    inputSchema: object({
      approval_id: str("The request's id."),
      approve: bool("true to approve, false to decline."),
      reason: str("The owner's reason, in their words. Kept either way."),
    }),
    annotations: SET,
    handler: async (args, ctx) => {
      const id = s(args, "approval_id");
      if (!id) return { pending: await approvals.listApprovals(ctx.userId, { status: "PENDING" }), recent: (await approvals.listApprovals(ctx.userId, { take: 20 })).filter((a) => a.status !== "PENDING") };
      if (typeof args.approve !== "boolean") throw new UserError("Say approve true or false.");
      return approvals.decideApproval(ctx.userId, ctx.person.name || ctx.person.email, id, args.approve, s(args, "reason") ?? "");
    },
  },
  {
    name: "create_listing",
    title: "Create a listing",
    description:
      "Write one version of a job for one board and get back the text to paste, in the board's own format, with the apply link built in. " +
      "Call get_board_guide for that board first and follow it. Write body in markdown adapted from the job's description for that board's reader; don't paste the description unchanged. " +
      "A second listing for the same job and board is a split test (variant B): change one thing (title, pay shown, opening lines) so listing_report can tell you which brought better applicants. " +
      "Returns warnings for anything the board would reject; fix them with update_listing before the person posts it. It doesn't post anything to the board: the person pastes it, then you mark it LIVE with update_listing.",
    inputSchema: object(
      {
        job_id: str("The job's id."),
        board: oneOf(BOARD_KEYS, "Which board this listing is for."),
        title: str("The title for this board, within its limit."),
        body: str("Markdown. Pay, apply link and 'how to apply' are handled for you; follow the board guide on what else to leave out."),
        variant: str("A, B, … Leave out to take the next free letter for this job on this board."),
        language: oneOf(LANGUAGES, "The language of the apply page's own wording (buttons, notices, errors): en (default), es (Spanish) or fil (Filipino). Write title, body and the form's questions in the same language yourself; only set this when the person asks for that language."),
      },
      ["job_id", "board", "title", "body"],
    ),
    annotations: ADD,
    handler: async (args, ctx) => {
      const l = await listings.createListing(ctx.userId, {
        jobId: need(args, "job_id"),
        board: need(args, "board"),
        title: need(args, "title"),
        body: s(args, "body") ?? "",
        variant: s(args, "variant"),
        language: s(args, "language"),
      });
      const full = await listings.getListing(ctx.userId, l.id, ctx.baseUrl);
      const b = boardByKey(l.board)!;
      return { id: l.id, board: l.board, variant: l.variant, applyUrl: full.applyUrl, postAt: b.postUrl, paste: full.rendered };
    },
  },
  {
    name: "get_listing",
    title: "Get a listing",
    description:
      "One listing with the exact text to paste into its board, the apply link, and any warnings. Use when the person asks for 'the Indeed version' again. " +
      "referralUrl is the apply link with the connected person's own referral code, for sharing with their network: applicants who use it are counted as theirs in listing_report's referrals.",
    inputSchema: object({ listing_id: str("The listing's id.") }, ["listing_id"]),
    annotations: READ,
    handler: async (args, ctx) => {
      const l = await listings.getListing(ctx.userId, need(args, "listing_id"), ctx.baseUrl);
      const ref = await team.referralCode(ctx.userId, ctx.person.id);
      return {
        id: l.id,
        jobId: l.jobId,
        board: l.board,
        variant: l.variant,
        status: l.status,
        language: l.language,
        title: l.title,
        body: l.body,
        applyUrl: l.applyUrl,
        /** The same link carrying this person's referral code: whoever applies through it is counted as theirs in listing_report. */
        referralUrl: `${l.applyUrl}?ref=${ref}`,
        externalUrl: l.externalUrl,
        spend: l.spendCents / 100,
        paste: l.rendered,
      };
    },
  },
  {
    name: "update_listing",
    title: "Update a listing",
    description:
      "Change a listing. Only what you send changes; body is replaced whole. Mark it LIVE once the person has posted it (and pass external_url, the board's link), PAUSED or CLOSED when they take it down. " +
      "spend is the TOTAL spent on this listing so far, not an increment; listing_report divides it by applicants. " +
      "LIVE is refused until the company has a name, because the apply page leads with it: ask the person for it and call update_company first.",
    inputSchema: object(
      {
        listing_id: str("The listing's id."),
        title: str("New title."),
        body: str("New markdown body, complete."),
        status: oneOf(LISTING_STATUS, "DRAFT, LIVE, PAUSED or CLOSED."),
        external_url: str("The listing's address on the board."),
        spend: num("Total spent on this listing so far, in the job's currency."),
        language: oneOf(LANGUAGES, "The language of the apply page's own wording (buttons, notices, errors): en (default), es (Spanish) or fil (Filipino). Write title, body and the form's questions in the same language yourself; only set this when the person asks for that language."),
      },
      ["listing_id"],
    ),
    annotations: SET,
    handler: async (args, ctx) => {
      const spend = n(args, "spend");
      const l = await listings.updateListing(ctx.userId, need(args, "listing_id"), {
        title: s(args, "title"),
        body: s(args, "body"),
        status: s(args, "status") as ListingStatus | undefined,
        externalUrl: s(args, "external_url"),
        spendCents: spend === undefined ? undefined : Math.round(spend * 100),
        language: s(args, "language"),
      });
      return { id: l.id, status: l.status, title: l.title, language: l.language, spend: l.spendCents / 100 };
    },
  },
  {
    name: "listing_report",
    title: "Compare listings",
    description:
      "Every listing of one job side by side: applicants, how many met the must-haves, tiers (A, B, C, unranked), how many reached interview, hires, spend, and cost per applicant, per qualified applicant and per A-tier applicant. " +
      "Reach for it for 'which board is working', 'did variant B beat A', 'where should I spend', or 'how many people has Ana referred' (referrals: applicants, A tier and hires per teammate whose referral link they used). Judge on A-tier and qualified applicants, not raw volume. " +
      "Tier counts include assistant proposals the person hasn't decided on (tiers.proposalsOnly says how many); say so. Small numbers are small: say so before calling a winner. " +
      "best names the leading listing, what it leads on, and whether there's enough to be confident. " +
      "retention counts, per listing, the hires with a check-in, how many left and how many were still there at 90 days (record_check_in): the board that brings people who stay can beat the one with the most A tiers. " +
      "nextTest is the one change to make next, or null: wait (too early to call), pause (a listing on the leader's board costing twice as much per A-tier, or ten applicants and no A; pausing is update_listing, so ask first), or write_variant (copy `from` and change ONE thing: the title, the pay line, the opening or the must-haves; say which, then create_listing with the same board and no variant letter). Pass its why on in your own words; never invent pay or must-haves the job doesn't have.",
    inputSchema: object({ job_id: str("The job's id.") }, ["job_id"]),
    annotations: READ,
    handler: async (args, ctx) => listings.listingReport(ctx.userId, need(args, "job_id")),
  },
  {
    name: "demographics_report",
    title: "Demographics survey counts",
    description:
      "Counts from the voluntary demographics survey (US EEO categories: gender, race or ethnicity, veteran status, disability), for one job or every job that offers it: how many chose each answer among those who answered, those who reached an interview, and those hired. " +
      "Any group under five shows as 'fewer than 5'. Reach for it only when the person asks how fair their hiring looks or for EEO numbers. It never says who answered what, and nothing else does: never guess at or mention an applicant's answers. " +
      "Turn the survey on for a US job with update_job demographics_survey true, only when the person asks.",
    inputSchema: object({ job_id: str("One job. Leave out for every job that offers the survey.") }),
    annotations: READ,
    handler: async (args, ctx) => demographics.demographicsReport(ctx.userId, s(args, "job_id")),
  },
  {
    name: "hiring_report",
    title: "Hiring report",
    description:
      "How hiring is going, across every job or one: how many applied in a window (90 days unless you say), how many reached each stage (funnel, with the share of applicants), median days spent in each stage, hires and median days from applying to hire, and applicants and hires per source. " +
      "Reach for it for 'how's hiring going', 'where do people get stuck', 'how long does a hire take', 'which board brings hires'. For one job's listings against each other, listing_report is the better fit. " +
      "Stage history starts in December 2026, so older moves aren't timed; the result's note says so, and so should you. Small numbers are small: say so before drawing a conclusion.",
    inputSchema: object({ job_id: str("Only this job. Leave it out for every job."), days: num("How far back to look, in days: 90 unless you say, up to 730.") }),
    annotations: READ,
    handler: async (args, ctx) => reports.hiringReport(ctx.userId, { jobId: s(args, "job_id"), jobIds: ctx.seat.jobIds, days: n(args, "days") }),
  },
  {
    name: "set_application_form",
    title: "Set the application form",
    description:
      "Set the questions on a job's apply page, which every listing of the job shares. REPLACES the whole form: to change one question, read it with get_job, edit, send all of them back. " +
      "Keep it short (3 to 6 questions): one or two must-haves as yes_no knockouts, one open long_text question that shows whether they read the post, and links. Save deeper questions for a screening form.",
    inputSchema: object({ job_id: str("The job's id."), questions: QUESTION_SCHEMA }, ["job_id", "questions"]),
    annotations: REPLACE,
    handler: async (args, ctx) => {
      const f = await forms.setApplicationForm(ctx.userId, need(args, "job_id"), args.questions);
      return { formId: f.id, questions: (f.questions as unknown[]).length };
    },
  },
  {
    name: "create_screening_form",
    title: "Create a screening form",
    description:
      "A second form for applicants you've shortlisted: work samples, scenario questions, setup checks, a short video. Returns the form's id; get_screening_link makes the personal link for each applicant. " +
      "For a work sample, use one task question with a brief that holds every fact the applicant needs and a realistic minutes figure (30 to 90 is kind); ask the person for the scenario rather than inventing their business details. " +
      "Open questions should be long_text so you can see how each answer was written. If you ask about AI use, say on the form that using AI is fine and you only want to understand how they work.",
    inputSchema: object({ job_id: str("The job's id."), name: str("What the applicant sees as the form's title."), questions: QUESTION_SCHEMA }, ["job_id", "questions"]),
    annotations: ADD,
    handler: async (args, ctx) => {
      const f = await forms.createScreeningForm(ctx.userId, need(args, "job_id"), s(args, "name") ?? "", args.questions);
      return { formId: f.id, name: f.name };
    },
  },
  {
    name: "update_form",
    title: "Update a form",
    description: "Replace a form's questions, and optionally its name. REPLACES every question: read with get_form first and send them all back. Answers already given keep the wording they were asked under.",
    inputSchema: object({ form_id: str("The form's id."), name: str("New name."), questions: QUESTION_SCHEMA }, ["form_id", "questions"]),
    annotations: REPLACE,
    handler: async (args, ctx) => {
      const f = await forms.replaceFormQuestions(ctx.userId, need(args, "form_id"), args.questions, s(args, "name"));
      return { formId: f.id, questions: (f.questions as unknown[]).length };
    },
  },
  {
    name: "get_form",
    title: "Get a form",
    description:
      "One form's questions, kind and name, and dropOff: how far people got through it in the last 30 days, counted anonymously (opened, started, reached each question, sent), with the question that loses the most people. " +
      "Reach for it for 'why aren't people finishing the form' or before cutting questions. Under 20 opens is too few to judge; say so.",
    inputSchema: object({ form_id: str("The form's id.") }, ["form_id"]),
    annotations: READ,
    handler: async (args, ctx) => {
      const f = await forms.getForm(ctx.userId, need(args, "form_id"));
      return { ...f, dropOff: await funnel.formFunnel(ctx.userId, f.id) };
    },
  },
  {
    name: "question_bank",
    title: "Questions you've asked before",
    description:
      "Every question from every application and screening form in the workspace, once each, most-used first, with the jobs it was asked on. " +
      "Reach for it before writing a new form, or when the person says 'use the same questions as last time' or 'the one about time zones': offer what they've asked before, then copy the chosen questions whole (id, type, options, knockout, brief) into set_application_form, create_screening_form or update_form, adjusting only what they ask. " +
      "search matches words in the wording, help or brief. Reads only.",
    inputSchema: object({
      search: str("Words to look for, e.g. 'time zone' or 'portfolio'."),
      exclude_job_id: str("Leave out questions only this job's forms asked (the job you're writing for)."),
      limit: num("Up to 200; default 50. The result says the total."),
    }),
    annotations: READ,
    handler: async (args, ctx) => forms.questionBank(ctx.userId, { search: s(args, "search"), excludeJobId: s(args, "exclude_job_id"), limit: n(args, "limit") }),
  },
  {
    name: "get_screening_link",
    title: "Get a screening link",
    description:
      "The personal link one applicant uses to fill in a screening form. It identifies them, so send it only to them. Pass move_to_screen true to move them to SCREEN at the same time. " +
      "This doesn't send anything: give the person the link to send, or draft the message with their mail tool.",
    inputSchema: object(
      { application_id: str("The application's id."), form_id: str("A SCREENING form of the same job."), move_to_screen: bool("Also move the application to SCREEN.") },
      ["application_id", "form_id"],
    ),
    annotations: SET,
    handler: async (args, ctx) => {
      const a = await applications.requireApplication(ctx.userId, need(args, "application_id"));
      const f = await forms.requireForm(ctx.userId, need(args, "form_id"));
      if (f.kind !== "SCREENING" || f.jobId !== a.jobId) throw new UserError("That form isn't a screening form for this applicant's job.");
      if (args.move_to_screen === true) await applications.moveStage(ctx.userId, a.id, "SCREEN");
      return { url: `${ctx.baseUrl}${applications.screeningPath(a.screenToken, f.slug)}` };
    },
  },
  {
    name: "list_applications",
    title: "List applications",
    description:
      "Applicants, newest first, one row each: job, stage, tier (decided and proposed), where they came from, whether they met the must-haves, and a provenance roll-up of their written answers (how many typed, pasted, injected, and likely written with AI). " +
      "Use it for 'who applied this week', 'who's waiting in NEW', or to find someone by name or email with search. Read get_application before judging anyone. " +
      "100 rows unless you raise limit (500 at most); the result says the total, and when there are more it gives nextCursor: call again with the same filters and cursor set to it for the next page. " +
      "compact: true returns only who, which job, stage, tier and when for each row, for skimming hundreds of people.",
    inputSchema: object({
      job_id: str("Only this job."),
      stage: oneOf(STAGE_VALUES, "Only this stage."),
      listing_id: str("Only applicants this listing brought."),
      qualified: bool("true: only those who met every knockout; false: only those who missed one."),
      tier: oneOf(TIER_VALUES, "Only this tier: the person's decision, or the proposal where they haven't decided."),
      sort: oneOf(["newest", "tier"], "newest (default), or tier: decided A first, then proposals, by rank."),
      search: str("Part of a name, an email address or a job title; case doesn't matter."),
      limit: num("Rows to return, up to 500."),
      cursor: str("nextCursor from the previous page, with the same filters, for the rows after it."),
      compact: bool("true: fewer fields per row (no email, source, step, must-haves or provenance)."),
    }),
    annotations: READ,
    handler: async (args, ctx) =>
      (args.compact === true ? applications.listApplicationsCompact : applications.listApplications)(ctx.userId, {
        jobId: s(args, "job_id"),
        jobIds: ctx.seat.jobIds,
        stage: s(args, "stage") as Stage | undefined,
        listingId: s(args, "listing_id"),
        qualified: typeof args.qualified === "boolean" ? args.qualified : undefined,
        tier: s(args, "tier") as Tier | undefined,
        sort: s(args, "sort") as "newest" | "tier" | undefined,
        search: s(args, "search"),
        limit: n(args, "limit"),
        cursor: s(args, "cursor"),
      }),
  },
  {
    name: "get_application",
    title: "Get an application",
    description:
      "One applicant whole: contact, the listing that brought them, every answer on every form with how it arrived, knockouts missed, and notes. " +
      "Each written answer has origin (TYPED, PASTED, MIXED, INJECTED for autofill or auto-typers, UNKNOWN), a one-line summary of what the page observed, and style signals with a label. " +
      "Read origin as observation and style as a weak hint: pasting from your own notes is pasting, and second-language writers trip style signals. Never call someone a cheat or reject them on provenance alone; " +
      "say what was observed ('pasted after 40 seconds away from the page', 'likely written with AI') and weigh it against what they said. " +
      "Work-sample answers also carry timeSpent: time in the answer box, how much of it typing, and time away from the page. It counts the box only, not reading the brief or drafting elsewhere, so read it as context. " +
      "Answers to file questions list their files; read_upload opens one (video answers are listed but can't be read here; the person watches them in the app). " +
      "Also returns interviews with their scorecards and any booking link, where the panel stands, every offer version, saved follow-up questions (probes), reference checks with what referees said, the read-only share link if it's on, " +
      "alsoAppliedTo (the same email's applications to other roles), signals (answers word for word the same as another applicant's, the same phone or email inbox as someone under another name, and earlier names this email applied as; notes says each in a sentence; mention them as things to ask about, never as proof, since templates and shared phones are common), and statusPage: the applicant's own page (received, under review, closed, plus forms and times waiting on them). It's personal to them; put it only in mail to this applicant. " +
      "referredBy names the teammate whose referral link they used. Once they're HIRED, handoff lists what's left (offer accepted, start date, welcome sent, job closed, everyone else told), each with how to finish it; offer to do the next one. " +
      "Interviews carry kit (the round's questions and what to listen for) and debrief: on a panel, verdicts stay hidden until everyone on it has filed, so scorecards shows only yours until then and debrief.waitingOn names who's left. Use the debrief tool once they have. " +
      "points is the forms' points per answer, a starting rank; poolConsent is the apply form's talent-pool box; checkIns, once HIRED, are the 30, 60 and 90-day check-ins; offers carry warnings when the pay is outside the job's band. " +
      "timeline true adds their history as one list, oldest first: applied, forms, stage moves, tier decisions, messages, notes, interviews, scorecards, offers and references, each with when. Use it for 'where are we with them' or 'what happened since'.",
    inputSchema: object(
      { application_id: str("The application's id."), timeline: bool("true to add the applicant's history as one dated list.") },
      ["application_id"],
    ),
    annotations: READ,
    handler: async (args, ctx) => {
      const id = need(args, "application_id");
      const { screenToken, sharePath, ...rest } = await applications.getApplication(ctx.userId, id, { jobIds: ctx.seat.panelId ? [] : ctx.seat.jobIds });
      const io = await interviews.interviewsAndOffers(ctx.userId, id, ctx.person.id);
      if (ctx.seat.panelId) {
        // An interviewer: the application and their own rounds, without anyone's verdict, tier, notes, messages or offers.
        const mine = new Set((await interviews.listInterviews(ctx.userId, { memberId: ctx.seat.panelId })).filter((i) => i.applicationId === id).map((i) => i.id));
        return {
          id: rest.id,
          stage: rest.stage,
          job: rest.job,
          candidate: { name: rest.candidate.name, links: rest.candidate.links },
          provenance: rest.provenance,
          probes: rest.probes,
          submissions: rest.submissions,
          interviews: io.interviews.filter((i) => mine.has(i.id)).map(({ bookingPath: _b, scorecards: _s, ...i }) => i),
        };
      }
      const refs = await references.listReferences(ctx.userId, id);
      const history =
        args.timeline === true
          ? (await timeline.applicantTimeline(ctx.userId, id, { full: seesEverything(ctx.seat.role) })).map(({ anchor: _a, ...e }) => e)
          : undefined;
      return {
        ...rest,
        ...(history ? { timeline: history } : {}),
        shareLink: sharePath ? `${ctx.baseUrl}${sharePath}` : null,
        statusPage: `${ctx.baseUrl}${statusPath(screenToken)}`,
        ...io,
        interviews: io.interviews.map(({ bookingPath, ...i }) => ({ ...i, bookingLink: bookingPath ? `${ctx.baseUrl}${bookingPath}` : null })),
        references: refs.map(({ path, ...r }) => ({ ...r, link: `${ctx.baseUrl}${path}` })),
      };
    },
  },
  {
    name: "rank_applicants",
    title: "Rank applicants",
    description:
      "Propose a tier (A, B or C) for applicants of one job, strongest first; the order you send is the rank. Saves PROPOSALS only: the person accepts or changes them in the app, and a tier they decided is never overwritten. " +
      "Before calling: get_job for the rubric and must-haves, then get_application for every applicant you rank. Use the job's rubric when it has one; otherwise " +
      TIER_MEANING +
      " Each reason names what in their application put them there, in a sentence the person can check. Provenance alone never moves anyone down a tier: weigh what they said, and suggest a follow-up question where an answer was pasted or likely written with AI. " +
      "Rank everyone you've read, not just the top. Returns which applicants already have a decided tier, so you can mention where you disagree. " +
      "When the job's forms give points per answer, list_applications and get_application carry points { score, max }: a starting order from the person's own rubric. Start from it, then move people up or down on what their written answers show, and say where you departed from it.",
    inputSchema: object(
      {
        job_id: str("The job's id."),
        rankings: {
          type: "array",
          description: "Strongest first. Each: { application_id, tier: A|B|C, reason }.",
          items: {
            type: "object",
            properties: { application_id: { type: "string" }, tier: { type: "string", enum: TIER_VALUES }, reason: { type: "string" } },
            required: ["application_id", "tier", "reason"],
          },
        },
      },
      ["job_id", "rankings"],
    ),
    annotations: SET,
    handler: async (args, ctx) => {
      if (!Array.isArray(args.rankings)) throw new UserError("rankings must be a list.");
      const rankings = (args.rankings as Json[]).map((r) => ({
        applicationId: need(r, "application_id"),
        tier: need(r, "tier").toUpperCase() as Tier,
        reason: need(r, "reason"),
      }));
      return applications.proposeTiers(ctx.userId, need(args, "job_id"), rankings);
    },
  },
  {
    name: "set_tier",
    title: "Set a tier",
    description:
      "Decide an applicant's tier, ONLY when the person tells you to ('make Ana an A', 'accept your ranking for the top three'). This is their decision, not a proposal; to propose, use rank_applicants. " +
      "Pass tier null to clear a decision, which leaves your proposal as the working tier. " +
      "For several people with the same tier ('make all three of them B'), give application_ids instead of application_id: all of them change or none do.",
    inputSchema: object(
      {
        application_id: str("The application's id."),
        application_ids: { type: "array", items: { type: "string" }, description: "Several applications' ids, up to 200, instead of application_id." },
        tier: { type: ["string", "null"], enum: [...TIER_VALUES, null], description: "A, B, C, or null to clear." },
        reason: str("Their reason, in their words if they gave one."),
      },
      ["tier"],
    ),
    annotations: SET,
    handler: async (args, ctx) => {
      const raw = args.tier;
      if (raw === undefined) throw new UserError("tier is required: A, B, C, or null to clear.");
      const tier = raw === null ? null : (String(raw).toUpperCase() as Tier);
      const many = list(args, "application_ids");
      if (many) {
        if (s(args, "application_id")) throw new UserError("Give application_id or application_ids, not both.");
        const set = await applications.setTierMany(ctx.userId, many, tier, s(args, "reason") ?? "", "mcp");
        return { set: set.length, tier, applications: set.map((x) => ({ id: x.id, name: x.name, was: x.was.tier })) };
      }
      const a = await applications.setTier(ctx.userId, need(args, "application_id"), tier, s(args, "reason") ?? "", "mcp");
      return { id: a.id, tier: a.tier, proposedTier: a.proposedTier };
    },
  },
  {
    name: "read_upload",
    title: "Open an applicant's file",
    description:
      "Open a file an applicant attached (ids are in get_application, under each answer's files). Images come back as images you can see: check a speed-test screenshot against the must-have, describe a work-setup photo, read a typing-test score. PDFs come back as the document. " +
      "Say what the file shows, not what you assume; a screenshot can be old or someone else's, so suggest asking for a live check when it matters.",
    inputSchema: object({ upload_id: str("The file's id.") }, ["upload_id"]),
    annotations: READ,
    handler: async (args, ctx) => {
      const u = await uploads.readUpload(ctx.userId, need(args, "upload_id"));
      const meta = await uploads.uploadMeta(ctx.userId, u.id);
      const data = Buffer.from(u.data).toString("base64");
      const note = { type: "text", text: `${u.filename} (${u.mimeType}, ${Math.round(u.size / 1024)} KB), the answer to "${meta.question}".` };
      if (u.mimeType.startsWith("image/") && u.mimeType !== "image/heic")
        return { [MCP_CONTENT]: [note, { type: "image", data, mimeType: u.mimeType }] };
      return {
        [MCP_CONTENT]: [note, { type: "resource", resource: { uri: `${ctx.baseUrl}${uploads.filePath(u.id)}`, mimeType: u.mimeType, blob: data } }],
      };
    },
  },
  {
    name: "add_applicant",
    title: "Add an applicant",
    description:
      "Put someone in a job's pipeline by hand: they applied inside a board (Upwork, LinkedIn Easy Apply, an OnlineJobs.ph message), were referred, or you sourced them. " +
      "People who use an apply link are added automatically; don't add them again. Copy only what you were given; never invent an email.",
    inputSchema: object(
      {
        job_id: str("The job's id."),
        name: str("Full name."),
        email: str("Email address. Required; it's how the same person is recognised across jobs."),
        phone: str("Phone, if given."),
        links: { type: "array", items: { type: "string" }, description: "Profile, portfolio or resume links." },
        source: str("Where they came from: 'upwork', 'referral: Ana', 'sourced on LinkedIn'."),
        listing_id: str("The listing they responded to, if any, so listing_report counts them."),
        note: str("Anything worth keeping from where you found them."),
      },
      ["job_id", "name", "email"],
    ),
    annotations: ADD,
    handler: async (args, ctx) => {
      const a = await applications.addApplicant(ctx.userId, {
        jobId: need(args, "job_id"),
        name: need(args, "name"),
        email: need(args, "email"),
        phone: s(args, "phone"),
        links: Array.isArray(args.links) ? args.links.filter((x): x is string => typeof x === "string") : undefined,
        source: s(args, "source"),
        listingId: s(args, "listing_id"),
        note: s(args, "note"),
      });
      return { applicationId: a.id, candidate: a.candidate.name, stage: a.stage };
    },
  },
  {
    name: "talent_pool",
    title: "Find past applicants for a job",
    description:
      "People who applied to your other jobs and did well there (tier A or B, decided or proposed, or reached an interview) but weren't hired, and whose application there is over: rejected, or the job closed. One row per person, their strongest past application first. " +
      "Reach for it when a new role opens, or the person asks 'anyone from before who'd fit?'. Leaves out anyone already in this job, anyone hired, and anyone who withdrew. " +
      "Only people who didn't untick the apply form's talent-pool box: consent yes means they ticked it; not asked means they applied before the box or were added by hand, so tell the person and let them decide whether to reach out. " +
      "Nothing is sent and nobody is added. Read get_application before suggesting someone; to bring one in, add_applicant with their email (source 'talent pool'), then prep_message for a note inviting them to apply, which the person approves.",
    inputSchema: object(
      {
        job_id: str("The job you're filling."),
        limit: num("People to return, up to 100. Default 25; the result says the total."),
      },
      ["job_id"],
    ),
    annotations: READ,
    handler: async (args, ctx) => applications.talentPool(ctx.userId, need(args, "job_id"), { limit: n(args, "limit") }),
  },
  {
    name: "merge_applicants",
    title: "Merge two applicants who are one person",
    description:
      "Fold a duplicate applicant into another: the same person who applied under two email addresses. Their applications to other jobs move across; where both applied to the same job, the duplicate's answers, notes, messages, interviews, references and history join the kept application, whose stage and tier stand, and the duplicate application goes. " +
      "The duplicate's address stays on the person, so replies from it still file and a new application from it joins them. Can't be undone. " +
      "get_application's signals.sharedContact names likely duplicates; a shared phone or inbox can also be two people, so ask the person before merging. Call with dry_run first and show what it would do.",
    inputSchema: object(
      {
        keep_application_id: str("An application of the person to keep. Their name and email stay."),
        duplicate_application_id: str("An application of the duplicate, to fold in."),
        dry_run: bool("true: say what would move without saving. Default false."),
      },
      ["keep_application_id", "duplicate_application_id"],
    ),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    handler: async (args, ctx) =>
      applications.mergeApplicants(ctx.userId, need(args, "keep_application_id"), need(args, "duplicate_application_id"), {
        dryRun: args.dry_run === true,
        writtenBy: "mcp",
        authorId: ctx.person.id,
      }),
  },
  {
    name: "import_applicants",
    title: "Import applicants from a board export",
    description:
      "Add everyone in an applicant export (Indeed, LinkedIn, Wellfound, a spreadsheet) to one job at once. Reach for it when the person pastes or attaches a CSV of applicants; for one or two people use add_applicant. " +
      "Pass the file's text as it is. Columns are recognised by their headers (name or first and last name, email, phone, profile and resume links); every other column is kept as a note on the applicant. If a column isn't found, the error lists the headers: ask which one it is, or pass columns. " +
      "dry_run defaults to true and saves nothing: it returns what would be added, who already applied, and which rows would be skipped and why. Show the person that summary, then call again with dry_run false. " +
      "Give listing_id when the export came from one of this job's listings, so listing_report counts those applicants against it. People already in this job are never added twice. Imported applicants have no answers, so they have no provenance.",
    inputSchema: object(
      {
        job_id: str("The job's id."),
        csv: str("The export's full text, header row first. Comma, tab or semicolon separated."),
        listing_id: str("The listing these applicants came through, if any."),
        source: str("Where they came from when there's no listing, e.g. 'indeed export'. Guessed from the headers when left out."),
        columns: {
          type: "object",
          description: `Name a column outright when the guess is wrong or missing, as field to header, e.g. {"email": "Contact"}. Fields: ${IMPORT_FIELDS.join(", ")}.`,
          properties: Object.fromEntries(IMPORT_FIELDS.map((f) => [f, { type: "string" }])),
          additionalProperties: false,
        },
        dry_run: bool("True (the default) previews and saves nothing. False adds them."),
      },
      ["job_id", "csv"],
    ),
    annotations: ADD,
    handler: (args, ctx) => {
      const cols = (args.columns && typeof args.columns === "object" ? args.columns : {}) as Record<string, unknown>;
      return imports.importApplicants(ctx.userId, {
        jobId: need(args, "job_id"),
        csv: need(args, "csv"),
        listingId: s(args, "listing_id"),
        source: s(args, "source"),
        columns: Object.fromEntries(Object.entries(cols).filter(([k, v]) => IMPORT_FIELDS.includes(k as ImportField) && typeof v === "string")),
        dryRun: args.dry_run !== false,
        writtenBy: "mcp",
      });
    },
  },
  {
    name: "schedule_interview",
    title: "Schedule or update an interview",
    description:
      "Record an interview with an applicant: the screening call, the work sample review, the final. With application_id it adds the next round; with interview_id it changes only the fields you send, including status (DONE, CANCELLED, NO_SHOW). " +
      "This keeps the record; it doesn't send an invite or touch anyone's calendar. To invite them, prep_message with kind INTERVIEW_INVITE, which reads what you saved here; sent from the mailbox, the invite carries a calendar file for the time. If you have the person's calendar connector, create the event there too, only when they ask. " +
      "Never invent a time or an interviewer: ask. Give scheduled_at in ISO 8601 with the time zone offset the person means. It doesn't move the applicant's stage; use move_stage if the person wants them in INTERVIEW. " +
      "When they didn't show: interview_id, status NO_SHOW and offer_times marks the no-show and opens the next round with the same details on a fresh booking link (bookingLink). It sends nothing; offer to draft a short note with the link (prep_message INTERVIEW_INVITE), which the person approves. " +
      "To let the applicant choose instead, pass offer_times: the times the person said they're free. That returns a booking link where the applicant sees those times in their own time zone and picks one, which becomes scheduled_at and, while receipts are on, sends them a confirmation with the calendar invite; no calendar needed. Offering again replaces the times; an empty list withdraws them. The invite then carries the link (prep_message INTERVIEW_INVITE).",
    inputSchema: object({
      application_id: str("The application, to add a new round."),
      interview_id: str("An interview's id, to change it."),
      title: str("What the conversation is: 'screening call', 'work sample review', 'final with the founder'. Required when adding."),
      format: oneOf(INTERVIEW_FORMATS, "video, phone or in_person."),
      scheduled_at: str("When, ISO 8601 with offset, e.g. 2026-11-20T14:00:00+08:00. Empty string clears it."),
      duration_min: num("Length in minutes."),
      interviewers: str("Who they'll meet, as the person said it."),
      location: str("A meeting link or an address."),
      member_ids: {
        type: "array",
        items: { type: "string" },
        description: "Teammates on the panel, by id from list_team. Replaces the list. A teammate with the interviewer role sees only the interviews they're on, so add them here for them to see this one.",
      },
      status: oneOf(["SCHEDULED", "DONE", "CANCELLED", "NO_SHOW"], "Only when changing an interview."),
      offer_times: { type: "array", items: { type: "string" }, description: "Times for the applicant to pick from, ISO 8601 with offset, up to twelve. Use instead of scheduled_at." },
    }),
    annotations: ADD,
    handler: async (args, ctx) => {
      const input = {
        title: s(args, "title"),
        format: s(args, "format"),
        scheduledAt: typeof args.scheduled_at === "string" ? args.scheduled_at : undefined,
        durationMin: n(args, "duration_min"),
        interviewers: s(args, "interviewers"),
        location: s(args, "location"),
        status: s(args, "status"),
        memberIds: list(args, "member_ids"),
      };
      const offer = args.offer_times;
      if (offer !== undefined) {
        if (!Array.isArray(offer) || offer.some((t) => typeof t !== "string")) throw new UserError("offer_times is a list of ISO 8601 times.");
        if (input.scheduledAt && offer.length) throw new UserError("Give either scheduled_at or offer_times, not both.");
        // Checked before anything is written, so a bad time doesn't leave a new round behind with no time on it.
        if (offer.length) interviews.offerSlots(offer as string[]);
      }
      const id = s(args, "interview_id");
      if (id && input.status === "NO_SHOW" && Array.isArray(offer) && offer.length) {
        const next = await interviews.rebookNoShow(ctx.userId, id, offer as string[]);
        const { userId: _u, bookToken, ...rest } = next;
        return { noShow: id, ...rest, bookingLink: bookToken ? `${ctx.baseUrl}${interviews.bookingPath(bookToken)}` : null };
      }
      let i = id ? await interviews.updateInterview(ctx.userId, id, input) : await interviews.addInterview(ctx.userId, need(args, "application_id"), input);
      if (offer !== undefined) i = await interviews.offerTimes(ctx.userId, i.id, offer as string[]);
      const { userId: _u, bookToken, ...rest } = i;
      return { ...rest, bookingLink: bookToken && rest.slots.length && !rest.scheduledAt ? `${ctx.baseUrl}${interviews.bookingPath(bookToken)}` : null };
    },
  },
  {
    name: "get_scorecard_link",
    title: "Get a scorecard link for an interviewer",
    description:
      "A link one interviewer uses to fill in their own scorecard without a Recruited account: their overall call, what they saw, and optional ratings. Reach for it when someone other than the person interviewed the applicant, or the person would rather the interviewer write it themselves. " +
      "The page shows the applicant's name, the interview and the job's rubric, and nothing else: no answers, no tier, and no other interviewer's verdict, so each card is independent. It works once; asking again for the same interviewer returns the same unused link. " +
      "Sends nothing: give the link to the person to pass on, or put it in a message they approve. What comes back lands as a scorecard on the interview, attributed to that interviewer.",
    inputSchema: object(
      { interview_id: str("The interview's id, from get_application or list_interviews."), interviewer: str("The interviewer's name, as it should appear on their scorecard.") },
      ["interview_id", "interviewer"],
    ),
    annotations: ADD,
    handler: async (args, ctx) => {
      const l = await interviews.scorecardLink(ctx.userId, need(args, "interview_id"), need(args, "interviewer"));
      return { interviewer: l.interviewer, link: `${ctx.baseUrl}${l.path}` };
    },
  },
  {
    name: "list_interviews",
    title: "List interviews",
    description:
      "Interviews across every open job, earliest first, with the applicant, the job, and how many scorecards say yes or no (filed says how many of the panel have filed; verdicts stay hidden until all have). Reach for it for 'what's on this week', 'who still needs a scorecard' (status DONE with no scorecards), or one job's interview loop. " +
      "Times are stored in UTC; say them in the person's time zone.",
    inputSchema: object({
      from: str("Start of the window, ISO 8601. Leave out for no start."),
      to: str("End of the window, ISO 8601."),
      job_id: str("Only this job."),
      status: oneOf(["SCHEDULED", "DONE", "CANCELLED", "NO_SHOW"], "Only this status."),
    }),
    annotations: READ,
    handler: (args, ctx) =>
      interviews.listInterviews(ctx.userId, {
        from: s(args, "from"),
        to: s(args, "to"),
        jobId: s(args, "job_id"),
        status: s(args, "status"),
        jobIds: ctx.seat.jobIds,
        memberId: ctx.seat.panelId,
        viewerId: ctx.person.id,
      }),
  },
  {
    name: "record_scorecard",
    title: "Record a scorecard",
    description:
      "Save one interviewer's verdict on one interview: a recommendation (STRONG_YES, YES, NO, STRONG_NO), optional ratings per criterion from 1 (well below the bar) to 4 (above it), and a summary. " +
      "Write it from what the interviewer told you, in their words, and attribute it to them; never fill in a rating they didn't give. Use the job's rubric (get_job) for the criteria when they rate against it. " +
      "On an interview with a panel, the connected person's own card counts as filed and nobody sees the verdicts until everyone has (blind debrief). " +
      "Adds; several interviewers each get their own scorecard. Marks a SCHEDULED interview DONE. It decides nothing: the person still decides the tier and the stage.",
    inputSchema: object(
      {
        interview_id: str("The interview's id, from get_application or list_interviews."),
        interviewer: str("Whose verdict this is. Leave out when it's the connected person's own."),
        recommendation: oneOf(RECOMMENDATIONS, "Their overall call."),
        ratings: {
          type: "array",
          description: "Optional. One entry per criterion they rated.",
          items: object({ criterion: str("What was rated."), score: num("1 well below, 2 below, 3 meets, 4 above the bar."), note: str("Why, in their words.") }, ["criterion", "score"]),
        },
        summary: str("What they said, briefly: evidence, not adjectives."),
      },
      ["interview_id", "recommendation"],
    ),
    annotations: ADD,
    handler: async (args, ctx) => {
      const c = await interviews.addScorecard(ctx.userId, need(args, "interview_id"), {
        // An interviewer writes only their own card, under their own name; anyone else leaving it out means their own too.
        interviewer: ctx.seat.panelId || !s(args, "interviewer") ? ctx.person.name || ctx.person.email : s(args, "interviewer")!,
        recommendation: need(args, "recommendation"),
        ratings: args.ratings,
        summary: s(args, "summary"),
        writtenBy: "mcp",
        // Their own card counts toward the panel's debrief; one recorded for someone else doesn't.
        memberId: ctx.seat.panelId || !s(args, "interviewer") || sameName(s(args, "interviewer")!, ctx.person) ? ctx.person.id : undefined,
      });
      return { id: c.id, interviewId: c.interviewId, recommendation: c.recommendation };
    },
  },
  {
    name: "debrief",
    title: "Debrief an applicant's interviews",
    description:
      "The panel's verdicts on one applicant side by side, once everyone has filed: each round's recommendations and summaries, and a grid of every rated criterion by interviewer. " +
      "On an interview with a panel (teammates on it, or scorecard links handed out), verdicts stay hidden from everyone until the whole panel has filed, so nobody's call leans on anyone else's; until then this returns who has filed and who it's waiting on. " +
      "Reach for it for 'how did Ana's interviews go', 'are we ready to decide on her', or 'debrief'. Lead with where the panel agrees and where it splits, and read any strong no in full. " +
      "With call (HIRE or NO_HIRE) and reason it records the team's decision, in their words, on the application; refused while anyone is still filing. Only when the person says what the call is. It moves nothing: the stage and the offer stay their next step.",
    inputSchema: object(
      {
        application_id: str("The application's id."),
        call: oneOf(DEBRIEF_CALLS, "Record the team's call: HIRE or NO_HIRE. Only when the person makes it."),
        reason: str("Why, in the team's words. Required with call."),
      },
      ["application_id"],
    ),
    annotations: SET,
    handler: async (args, ctx) => {
      const call = s(args, "call");
      return interviews.debrief(ctx.userId, need(args, "application_id"), ctx.person.id, call ? { call, reason: s(args, "reason") ?? "", by: ctx.person.name || ctx.person.email } : undefined);
    },
  },
  {
    name: "record_offer",
    title: "Record an offer",
    description:
      "Write down an offer to an applicant. With application_id it saves a NEW VERSION: terms you leave out carry over from the version before (the first takes currency and period from the job), so a counter at a higher figure is just pay_amount. Every version is kept, which is the history of the negotiation. " +
      "With offer_id and status it changes only that version's status: EXTENDED once it has gone to them, then ACCEPTED, DECLINED or WITHDRAWN. " +
      "Only the terms the person gave you; never fill a gap with a plausible number. Returns pay formatted and which terms changed from the last version. " +
      "It sends nothing: to write the offer email, prep_message with kind OFFER, which reads the latest version. It doesn't move the stage. " +
      "warnings says when the pay is over (or under) the band set on the job; read it to the person before the offer goes out. When the owner has approvals on and you're connected as a teammate, EXTENDED waits for the owner's sign-off (pendingApproval). " +
      "Each version has link, the applicant's own page where they read the terms and accept (typing their name) or decline. The page shows the terms only once the version is EXTENDED, and only the latest version can be answered; their answer shows as the status, with answeredBy applicant.",
    inputSchema: object({
      application_id: str("The application, to save a new version."),
      offer_id: str("An offer version's id, to change only its status."),
      title: str("The job title on the offer. Defaults to the job's."),
      pay_amount: num("Whole number in the currency, e.g. 40000."),
      pay_currency: str("ISO code, e.g. PHP, USD."),
      pay_period: oneOf(PAY_PERIODS, "hour, month or year."),
      start_date: str("ISO date, e.g. 2026-12-01."),
      hours: str("Hours and schedule as the person said them."),
      terms: str("Anything else agreed, markdown: probation, equipment, leave."),
      respond_by: str("ISO date they're asked to answer by."),
      status: oneOf(OFFER_STATUSES, "DRAFT (default for a new version), EXTENDED, ACCEPTED, DECLINED, WITHDRAWN."),
    }),
    annotations: ADD,
    handler: async (args, ctx) => {
      const offerId = s(args, "offer_id");
      if (offerId) {
        const o = await interviews.setOfferStatus(ctx.userId, offerId, need(args, "status"), actorOf(ctx));
        return { id: o.id, version: o.version, status: o.status, ...waiting("OFFER", o.pendingApproval) };
      }
      const { userId: _u, ...o } = await interviews.recordOffer(ctx.userId, need(args, "application_id"), {
        title: s(args, "title"),
        payAmount: n(args, "pay_amount"),
        payCurrency: s(args, "pay_currency"),
        payPeriod: s(args, "pay_period"),
        startDate: s(args, "start_date"),
        hours: s(args, "hours"),
        terms: s(args, "terms"),
        respondBy: s(args, "respond_by"),
        status: s(args, "status"),
      }, actorOf(ctx));
      const { token, pendingApproval, ...rest } = o;
      return { ...rest, ...waiting("OFFER", pendingApproval), link: token ? `${ctx.baseUrl}${interviews.offerPath(token)}` : null };
    },
  },
  {
    name: "record_check_in",
    title: "Record a 30, 60 or 90-day check-in",
    description:
      "How a hire is going, 30, 60 or 90 days after they started (the accepted offer's start date, or when they were moved to HIRED): STAYING, AT_RISK or LEFT, and a note in the person's words. " +
      "The daily brief lists check-ins that are due; get_application shows a hire's three. Recording one feeds listing_report's retention, which shows which boards bring people who stay. " +
      "Only from what the person tells you; never guess how a hire is doing. Recording the same day again replaces it. Only for applicants who are HIRED.",
    inputSchema: object(
      {
        application_id: str("The hire's application id."),
        day: num("30, 60 or 90."),
        outcome: oneOf(checkins.CHECK_IN_OUTCOMES, "STAYING (going well), AT_RISK (a concern worth acting on) or LEFT."),
        note: str("What the person said, briefly."),
      },
      ["application_id", "day", "outcome"],
    ),
    annotations: SET,
    handler: async (args, ctx) =>
      checkins.recordCheckIn(ctx.userId, need(args, "application_id"), { day: n(args, "day") ?? 0, outcome: need(args, "outcome"), note: s(args, "note") }),
  },
  {
    name: "move_stage",
    title: "Move an applicant",
    description:
      "Move an application to another stage: NEW, SCREEN, INTERVIEW, OFFER, HIRED or REJECTED. " +
      "When the job has its own steps (get_job's steps, like 'Trial task'), give step instead, by name or id: that sets the stage it sits in. A stage alone puts them on that stage's first step. " +
      "To move several people at once (\"move everyone who did the trial to interview\"), give application_ids instead of application_id: all of them move or none do, and a step is found by name in each one's own job. " +
      "Moving sends the applicant nothing; offer to draft the matching message with prep_message, or draft_messages for several.",
    inputSchema: object({
      application_id: str("The application's id."),
      application_ids: { type: "array", items: { type: "string" }, description: "Several applications' ids, up to 200, instead of application_id." },
      stage: oneOf(STAGE_VALUES, "The new stage. Leave out when you give step."),
      step: str("One of the job's own steps, by name or id. Use when the person names a step rather than a stage."),
    }),
    annotations: SET,
    handler: async (args, ctx) => {
      const many = list(args, "application_ids");
      if (many) {
        if (s(args, "application_id")) throw new UserError("Give application_id or application_ids, not both.");
        const moved = await applications.moveMany(ctx.userId, many, s(args, "stage") as Stage | undefined, s(args, "step"));
        return { moved: moved.length, applications: moved };
      }
      const a = await applications.moveStage(ctx.userId, need(args, "application_id"), s(args, "stage") as Stage | undefined, s(args, "step"));
      return { id: a.id, stage: a.stage, step: a.stepLabel };
    },
  },  {
    name: "archive_applications",
    title: "Archive applicants",
    description:
      "Take applications out of every list and count without deleting anything: a duplicate, a test entry, spam, someone who applied to the wrong role. " +
      "To turn someone down, move them to REJECTED instead; that's a decision, and the status page and reports count it. Archiving is reversible: restore true brings them back exactly as they were. " +
      "This is not a data deletion; when someone asks for their data to be removed, use delete_applicant_data.",
    inputSchema: object(
      {
        application_ids: { type: "array", items: { type: "string" }, description: "The applications' ids, up to 200." },
        restore: bool("true brings archived applications back instead."),
      },
      ["application_ids"],
    ),
    annotations: SET,
    handler: async (args, ctx) => {
      const ids = list(args, "application_ids") ?? [];
      const restore = args.restore === true;
      const done = await applications.archiveMany(ctx.userId, ids, restore);
      return { [restore ? "restored" : "archived"]: done.length, applications: done.map((d) => ({ id: d.id, name: d.name })) };
    },
  },
  {
    name: "snooze_applicants",
    title: "Snooze applicants",
    description:
      "Keep applicants off Today and the daily brief until a date, when they're waiting on something outside the process: 'she's travelling until the 20th', 'hold Ben until the budget's approved'. " +
      "They stay in every list, on their stage, with their tier; booked interviews still show. until null wakes them now. Nothing is sent to anyone.",
    inputSchema: object(
      {
        application_id: str("The application's id."),
        application_ids: { type: "array", items: { type: "string" }, description: "Several applications' ids, up to 200, instead of application_id." },
        until: { type: ["string", "null"], description: "When they come back, ISO 8601: a date (2026-12-21, which means that morning in UTC) or a date and time. At most six months ahead. null wakes them." },
      },
      ["until"],
    ),
    annotations: SET,
    handler: async (args, ctx) => {
      if (args.until === undefined) throw new UserError("until is required: a date, or null to wake them.");
      const raw = args.until;
      const until = raw === null ? null : new Date(String(raw));
      const many = list(args, "application_ids");
      if (many && s(args, "application_id")) throw new UserError("Give application_id or application_ids, not both.");
      const ids = many ?? [need(args, "application_id")];
      const done = await applications.snoozeMany(ctx.userId, ids, until);
      return { [until ? "snoozed" : "woken"]: done.length, until: until?.toISOString() ?? null, applications: done.map((d) => ({ id: d.id, name: d.name })) };
    },
  },
  {
    name: "add_note",
    title: "Add a note",
    description:
      "Add a note to an application: a call summary, a reference, why you moved them. Adds; never replaces. " +
      "Writing @ and a teammate's first name (\"@Sam can you call her?\") mentions them: it shows on their Today. Only teammates who can open this applicant can be mentioned; unmatched lists any @name that matched nobody.",
    inputSchema: object({ application_id: str("The application's id."), body: str("The note.") }, ["application_id", "body"]),
    annotations: ADD,
    handler: async (args, ctx) => {
      const note = await applications.addNote(ctx.userId, need(args, "application_id"), need(args, "body"), "mcp", ctx.person.id);
      return { id: note.id, mentioned: note.mentions.length, ...(note.unmatched.length ? { unmatched: note.unmatched } : {}) };
    },
  },
  {
    name: "prep_message",
    title: "Prepare a message to an applicant",
    description:
      "Call this FIRST before writing any email to an applicant: a screening invite, an interview invite, a rejection, an offer. " +
      "Returns who they are, the role, their stage and tier, their personal screening links (with whether they already filled each in and which files each asks for), their own status page, every message they were sent before, guidance for this kind of message, and the person's saved templates for it. " +
      "When a template fits, start from its words (draft_messages with template_id fills it in for them) rather than writing fresh. " +
      "Follow the guidance. Never invent a time, a pay figure, a start date or a reason: if the person didn't give you one, ask. Never mention how an applicant's answers were typed or pasted in anything sent to them. " +
      "Then save the draft with save_message. Saves nothing itself.",
    inputSchema: object(
      { application_id: str("The application's id."), kind: oneOf(MESSAGE_KINDS, "What the message is for. OTHER for anything else.") },
      ["application_id", "kind"],
    ),
    annotations: READ,
    handler: (args, ctx) => messages.prepMessage(ctx.userId, need(args, "application_id"), need(args, "kind"), ctx.baseUrl),
  },
  {
    name: "save_message",
    title: "Save or mark a message",
    description:
      "Save a message to an applicant as a draft, or record that it was sent by hand. Saving never sends anything. " +
      "To send a draft: if the person connected a mailbox (set_mailbox shows it), show them the draft and call send_message once they say send. " +
      "Otherwise use their own mail connector if you have one, only after they say send, then call this again with message_id and status SENT; " +
      "or tell them the draft is on the applicant's page in Recruited, where Open in email puts it in their mail app. " +
      "Without message_id it adds a new message. With message_id it changes that draft: subject and body replace what was there. A SENT message can't be edited, because it is the record of what the applicant was told. " +
      "An INTERVIEW_INVITE is tied to the applicant's one upcoming interview with a time, or to interview_id when they have several; sent from the mailbox, it carries a calendar invite for that time. " +
      "Returns the message with a mailto link and the interview it's tied to.",
    inputSchema: object({
      application_id: str("The application's id. Required when adding a new message."),
      message_id: str("A message's id, to change a draft or mark it sent. Leave out to add a new one."),
      kind: oneOf(MESSAGE_KINDS, "What the message is for. Required when adding."),
      subject: str("The subject line."),
      body: str("The whole message, plain text, as the applicant will read it. Replaces the draft's body when message_id is given."),
      status: oneOf(["DRAFT", "SENT"], "DRAFT (default) or SENT once it has actually gone out."),
      interview_id: str("The interview this message is about, from prep_message's interviews, when adding. Its calendar invite goes with it from the mailbox."),
      channel: oneOf(["email", "whatsapp", "sms"], "email (default), or whatsapp or sms when the workspace has a Twilio account (set_text_messaging) and the applicant asked to be reached there or doesn't read email. Text messages have no subject, stay under 1,600 characters, and go to the phone on their record."),
    }),
    annotations: ADD,
    handler: async (args, ctx) => {
      const status = s(args, "status") as "DRAFT" | "SENT" | undefined;
      const id = s(args, "message_id");
      const m = id
        ? await messages.updateMessage(ctx.userId, id, { subject: s(args, "subject"), body: s(args, "body"), status })
        : await messages.saveMessage(ctx.userId, {
            applicationId: need(args, "application_id"),
            kind: need(args, "kind"),
            subject: s(args, "subject"),
            body: need(args, "body"),
            status,
            interviewId: s(args, "interview_id"),
            writtenBy: "mcp",
            channel: s(args, "channel"),
          });
      const all = await messages.listMessages(ctx.userId, m.applicationId);
      const saved = all.find((x) => x.id === m.id)!;
      return {
        id: saved.id,
        kind: saved.kind,
        status: saved.status,
        sentAt: saved.sentAt,
        subject: saved.subject,
        interviewId: saved.interviewId,
        mailto: saved.mailto,
        page: `${ctx.baseUrl}/applications/${m.applicationId}`,
      };
    },
  },
  {
    name: "draft_messages",
    title: "Draft one message to several applicants",
    description:
      "Write one message once and save a draft of it for each of several applicants: a screening invite to everyone you just moved to screening, a rejection to the ones you're passing on, an update to a whole job. " +
      "Use prep_message on one of them first for the guidance on that kind of message, and write it the way that guidance says. " +
      "subject and body may use {first_name}, {job}, {company}, {sender}, {status_link} (each applicant's own status page) and {screening_link} (their own link to the job's screening form, when it has exactly one), filled in per person; any other {placeholder} is refused, so write out anything else, and if a detail differs per person (an interview time, a reason), message them one at a time instead. " +
      "Never invent a time, a pay figure or a reason the person didn't give you. Not for offers. " +
      "dry_run defaults to TRUE: it returns the first message filled in and who it would go to, saving nothing. Show the person that, then call again with dry_run false to save the drafts. " +
      "Skips anyone who already has an unsent draft of the same kind. It never sends: once the person has read the drafts and said send, send_message with message_ids sends the batch. " +
      "When the person has saved wording for this (prep_message lists the templates for each kind), pass template_id instead of kind, subject and body; it drafts one person or fifty the same way.",
    inputSchema: object(
      {
        application_ids: { type: "array", items: { type: "string" }, description: "The applications to write to, up to 50, from list_applications." },
        kind: oneOf(BULK_KINDS, "What the message is for. Offers are written one at a time. Not needed with template_id."),
        subject: str("The subject line. May use the placeholders."),
        body: str("The message as each applicant will read it, plain text, with placeholders for what differs per person. Not with template_id."),
        template_id: str("A saved template's id, from prep_message's templates, to draft its words instead of writing subject and body."),
        dry_run: bool("true (default) to preview without saving; false to save a draft for each."),
      },
      ["application_ids"],
    ),
    annotations: ADD,
    handler: async (args, ctx) => {
      return messages.draftMany(ctx.userId, {
        applicationIds: list(args, "application_ids") ?? [],
        templateId: s(args, "template_id"),
        kind: s(args, "kind"),
        subject: s(args, "subject"),
        body: s(args, "body"),
        dryRun: args.dry_run !== false,
        writtenBy: "mcp",
        baseUrl: ctx.baseUrl,
      });
    },
  },
  {
    name: "save_message_template",
    title: "Save message wording to reuse",
    description:
      "Save wording the person wants to reuse for a kind of message: their rejection, their screening invite, the update they send when a role closes. " +
      "Reach for it when they say 'save this as my rejection', 'use this wording every time', or ask to change or remove saved wording. Not for writing to an applicant: that's prep_message and save_message, or draft_messages with template_id. " +
      `subject and body may use ${BULK_PLACEHOLDERS.map((k) => `{${k}}`).join(", ")}, filled in per applicant when a draft is made; any other placeholder is refused, so write the rest out. Use the person's own words; don't invent policies, deadlines or promises. ` +
      "Without template_id it adds one (name, kind and body required). With template_id it changes that one: each field you send replaces what was there, the rest stay. With template_id and delete true it removes it. " +
      "starters true adds four plain starting points (a screening invite, an interview invite, two rejections), skipping names already taken. Saving sends nothing. Returns every saved template.",
    inputSchema: object({
      template_id: str("The template to change or delete. Leave out to add a new one."),
      name: str("What the person calls it: 'Rejection after an interview'. Unique in the workspace."),
      kind: oneOf(TEMPLATE_KINDS, "What it's for. Offers have no templates: their terms come from the recorded offer."),
      subject: str("The subject line."),
      body: str("The message as an applicant will read it, plain text, with placeholders for what differs per person."),
      delete: bool("true with template_id to remove that template."),
      starters: bool("true to add the four starting templates. Nothing else is needed."),
    }),
    annotations: SET,
    handler: async (args, ctx) => {
      const id = s(args, "template_id");
      if (args.starters === true) {
        const added = await templates.addStarterTemplates(ctx.userId);
        return { added, templates: await templates.listTemplates(ctx.userId) };
      }
      if (args.delete === true) {
        if (!id) throw new UserError("Name the template to delete with template_id.");
        await templates.deleteTemplate(ctx.userId, id);
        return { deleted: id, templates: await templates.listTemplates(ctx.userId) };
      }
      const saved = await templates.saveTemplate(ctx.userId, { id, name: s(args, "name"), kind: s(args, "kind"), subject: s(args, "subject"), body: s(args, "body") });
      return { saved, templates: await templates.listTemplates(ctx.userId) };
    },
  },
  {
    name: "send_message",
    title: "Send a draft from the person's mailbox",
    description:
      "SENDS A REAL EMAIL to an applicant from the person's own connected mailbox, and it can't be recalled. " +
      "Call it ONLY after the person has seen this exact draft, subject and body, in this conversation and said send. Approval of a plan, a template or a different draft is not approval of this one; when sending to several applicants, show each draft (or one in full and the rest as a list) and get a yes for the batch first. " +
      "It sends a draft saved with save_message, to the address on the applicant's record (there is no way to give another address), and marks it SENT. A WhatsApp or SMS draft goes the same way through the workspace's Twilio account to the phone on their record, under the same rule: only after the person said send. " +
      "It refuses when no mailbox is connected (then send through the person's mail connector or their app, and mark it with save_message status SENT), when the draft was already sent, and past 150 sends in 24 hours. " +
      "If their mail server refuses, nothing is marked sent and the server's reason comes back: tell the person in plain words. " +
      "message_ids sends a batch the person approved (from draft_messages), up to 50: the daily limit is checked for the whole batch first, then each is sent; one that fails is reported and the rest still go. " +
      "send_at sends message_id later instead, the same approval needed: 'morning' is 9:00 the next morning where the applicant is (their time zone comes from their browser; UTC when unknown), or an ISO 8601 time with an offset, up to 30 days ahead. It goes within a few minutes of that time; send_at '' takes it off the schedule. A draft that couldn't go at its time stays a draft with the reason.",
    inputSchema: object({
      message_id: str("The draft's id, from save_message."),
      message_ids: { type: "array", items: { type: "string" }, description: "Several drafts' ids, up to 50, instead of message_id. Only drafts the person saw and said send to." },
      send_at: str("Send message_id later: 'morning' (9:00 their time) or an ISO 8601 time. '' cancels a scheduled send."),
    }),
    annotations: SEND,
    handler: async (args, ctx) => {
      const many = list(args, "message_ids");
      if (many) {
        if (s(args, "message_id")) throw new UserError("Give message_id or message_ids, not both.");
        return mailbox.sendMany(ctx.userId, many);
      }
      const at = s(args, "send_at");
      if (at !== undefined) {
        const later = await mailbox.scheduleSend(ctx.userId, need(args, "message_id"), at === "" ? null : at === "morning" ? "morning" : new Date(at));
        return { id: later.id, status: later.status, sendAt: later.sendAt, page: `${ctx.baseUrl}/applications/${later.applicationId}` };
      }
      const m = await mailbox.sendMessage(ctx.userId, need(args, "message_id"));
      return { id: m.id, status: m.status, sentAt: m.sentAt, sentVia: m.sentVia, page: `${ctx.baseUrl}/applications/${m.applicationId}` };
    },
  },
  {
    name: "set_mailbox",
    title: "Connect the mailbox Recruited sends from",
    description:
      "The person's own email account, over SMTP, which is how Recruited sends: send_message for drafts they approve, and an automatic receipt to each person who applies through an apply link. Mail always goes from their address; the server never sends as itself. " +
      "With no arguments it shows what's connected (never the password), today's sends against the daily limit of 150, and the receipt's wording. " +
      "To connect: host, port, security, username, password and from_email. For Gmail that's smtp.gmail.com, 587, starttls, their address, and an app password from their Google account (Security, App passwords; it needs 2-step verification on); for Microsoft 365, smtp.office365.com, 587, starttls. Ask for every value; never guess a server or a password. " +
      "A password typed into a conversation stays in its history, so offer Settings in the Recruited app as the place to type it; send it here only if they prefer. " +
      "It signs in to the server before saving and saves nothing if that fails. disconnect: true removes the mailbox. " +
      "receipt_on turns the automatic receipt on or off (it's on once a mailbox is connected); while it's on, an applicant who picks a time on a booking link also gets a confirmation with a calendar invite. " +
      "imap_host turns on replies: every fifteen minutes Recruited reads the same account's inbox (read-only, same username and password) and files each email FROM an applicant under their application, quoted history cut; mail from anyone else is never stored. For Gmail that's imap.gmail.com, for Microsoft 365 outlook.office365.com. replies false stops it. " +
      "reminders true emails each applicant the day before an interview that has a time, repeating the agreed time and place with the invite; it's off until the person asks for it, because it goes out without them pressing send. " +
      "receipt_subject and receipt_body replace its wording and may use {first_name}, {job}, {company}, {sender} and {status_link} (the applicant's own status page); an empty string goes back to the built-in wording. A receipt says the application arrived. Don't let it promise a reply, a timeline or a decision unless the person wrote that promise themselves.",
    inputSchema: object({
      host: str("The SMTP server, e.g. smtp.gmail.com."),
      port: num("Usually 587 (starttls) or 465 (tls)."),
      security: oneOf(SECURITY, "starttls (port 587, the usual), tls (port 465), or none, only for a relay on the same private network."),
      username: str("The sign-in name, usually the email address."),
      password: str("The password or app password. Leave out to keep the saved one when changing other settings."),
      from_email: str("The address applicants see and reply to."),
      from_name: str("The name applicants see, e.g. 'Dana at Acme'."),
      disconnect: bool("true removes the mailbox. Nothing is sent from Recruited after that."),
      receipt_on: bool("Send the automatic receipt to each person who applies."),
      receipt_subject: str("The receipt's subject. Empty string for the built-in one."),
      receipt_body: str("The receipt's text. Empty string for the built-in one."),
      reminders: bool("true to remind applicants the day before each interview with a time; false to stop. Only when the person asked for it."),
      imap_host: str("To read applicants' replies: the account's IMAP server, e.g. imap.gmail.com or outlook.office365.com."),
      imap_port: num("The IMAP port, usually 993."),
      replies: bool("false stops reading replies. To turn it on, give imap_host."),
    }),
    annotations: SET,
    handler: async (args, ctx) => {
      if (args.disconnect === true) return mailbox.disconnectMailbox(ctx.userId);
      let out = undefined as Awaited<ReturnType<typeof mailbox.getMailbox>> | undefined;
      if (s(args, "host") !== undefined) {
        out = await mailbox.connectMailbox(ctx.userId, {
          host: need(args, "host"),
          port: n(args, "port"),
          security: s(args, "security"),
          username: need(args, "username"),
          password: s(args, "password"),
          fromEmail: need(args, "from_email"),
          fromName: s(args, "from_name"),
          siteUrl: ctx.baseUrl,
        });
      }
      const on = typeof args.receipt_on === "boolean" ? args.receipt_on : undefined;
      const reminders = typeof args.reminders === "boolean" ? args.reminders : undefined;
      if (on !== undefined || reminders !== undefined || s(args, "receipt_subject") !== undefined || s(args, "receipt_body") !== undefined)
        out = await mailbox.setReceipt(ctx.userId, { on, reminders, subject: s(args, "receipt_subject"), body: s(args, "receipt_body"), siteUrl: ctx.baseUrl });
      if (s(args, "imap_host") !== undefined || args.replies === false) {
        await replies.setReplies(ctx.userId, { host: s(args, "imap_host"), port: n(args, "imap_port"), on: args.replies === false ? false : undefined });
        out = await mailbox.getMailbox(ctx.userId);
      }
      return out ?? mailbox.getMailbox(ctx.userId);
    },
  },
  {
    name: "set_text_messaging",
    title: "Connect WhatsApp and SMS (Twilio)",
    description:
      "The workspace's own Twilio account, so drafts can go to applicants by WhatsApp or SMS: for people who don't read email, which is common for OnlineJobs.ph applicants. Off until the owner connects one; Recruited signs up for nothing and pays for nothing. " +
      "With no arguments it shows what's connected (never the token) and today's sends against the limit of 150. To connect: account_sid and auth_token from the Twilio console, and the sender numbers they set up there (whatsapp_from for an approved WhatsApp sender, sms_from for a Twilio number). It checks them with Twilio before saving. account_sid '' disconnects. " +
      "Only the owner, and only with their own credentials: never suggest a provider plan or sign them up. WhatsApp allows free-form messages only within 24 hours of the applicant writing to that number; outside it Twilio refuses and the reason comes back. Receipts stay email.",
    inputSchema: object({
      account_sid: str("The Twilio account SID, starting AC. Empty string disconnects."),
      auth_token: str("The account's auth token. Leave out to keep the saved one."),
      whatsapp_from: str("The WhatsApp sender, international form, e.g. +14155550100. Empty string removes it."),
      sms_from: str("The SMS sender number, international form. Empty string removes it."),
    }),
    annotations: SET,
    handler: async (args, ctx) => {
      const sid = s(args, "account_sid");
      if (sid === undefined) return texting.textingStatus(ctx.userId);
      return texting.setTexting(ctx.userId, { accountSid: sid, authToken: s(args, "auth_token"), whatsappFrom: s(args, "whatsapp_from"), smsFrom: s(args, "sms_from") });
    },
  },
  {
    name: "set_brief_email",
    title: "Email me the daily brief",
    description:
      "The connected person's own daily email, sent to their own address from the workspace's mailbox, once a day at the hour they pick in their time zone. Anyone on the team can set their own; it never changes anyone else's. " +
      "An owner or recruiter gets what daily_brief returns; a hiring manager or interviewer gets their interviews in the next two days and the ones still waiting for a scorecard. A day with nothing in it sends nothing, and it never goes to an applicant. " +
      "With no arguments it shows the current setting. Ask for the hour and time zone rather than guessing; a time zone is an IANA name such as America/New_York or Asia/Manila. It needs a mailbox connected to the workspace (set_mailbox, the owner's).",
    inputSchema: object({
      on: bool("true to start the email, false to stop it."),
      hour: num("The hour to send it, 0 to 23, in time_zone. Defaults to 8."),
      time_zone: str("The person's IANA time zone, e.g. Europe/London."),
    }),
    annotations: SET,
    handler: (args, ctx) =>
      briefMail.setBriefEmail(ctx.person.id, { on: typeof args.on === "boolean" ? args.on : undefined, hour: n(args, "hour"), timeZone: s(args, "time_zone") }),
  },
  {
    name: "set_webhooks",
    title: "Tell Slack or another system what happens",
    description:
      "Post to a Slack channel (an incoming webhook URL from their Slack workspace) or send JSON to any https address when something happens in hiring. Events: applied (someone applies through an apply link), a_tier (someone is put in A tier, or Claude proposes A), stage (someone moves stage), hired, booked (an applicant picks an interview time). " +
      "With no arguments it lists the hooks, their events and how the last delivery went. url adds one (events default to applied, a_tier and hired; a hooks.slack.com URL is sent as Slack text, anything else as signed JSON with an X-Recruited-Signature header). webhook_id with events replaces that hook's events; with remove true it deletes it; with test true it sends a test line now and says what the other end answered. " +
      "What leaves is the applicant's name, the job, the stage or tier and a link into Recruited, never an email, phone, answer or note. Only https to a public address. Ask the person for the URL; never make one up.",
    inputSchema: object({
      url: str("To add a hook: the https URL, e.g. a Slack incoming webhook."),
      events: { type: "array", items: { type: "string", enum: [...notifyData.EVENTS] }, description: "Which events it gets." },
      webhook_id: str("An existing hook, to change, test or remove."),
      test: bool("true sends a test line to webhook_id now."),
      remove: bool("true deletes webhook_id."),
    }),
    annotations: SET,
    handler: async (args, ctx) => {
      const id = s(args, "webhook_id");
      if (s(args, "url")) return notifyData.addWebhook(ctx.userId, { url: need(args, "url"), events: list(args, "events") });
      if (id && args.remove === true) {
        await notifyData.removeWebhook(ctx.userId, id);
        return { removed: id };
      }
      if (id && args.test === true) return notifyData.testWebhook(ctx.userId, id);
      if (id) return notifyData.updateWebhook(ctx.userId, id, { events: list(args, "events") });
      return notifyData.listWebhooks(ctx.userId);
    },
  },
  {
    name: "export_applicant_data",
    title: "Export everything held about one applicant",
    description:
      "Reach for this when an applicant asks what you hold about them (a data access request), or the person wants one applicant's whole record in one place. " +
      "Find them by application_id or by email. Returns everything this workspace holds about that person, archived applications included: contact details, every application with stage and tier, every answer with how it arrived, files by name, messages, notes, interviews with scorecards, offers and what references said (not the referees' own contact details). " +
      "Read-only. Notes and scorecards are in it because they are about the applicant; tell the person that before they send it on, and let them decide what to share. The app's applicant page has the same export as a download.",
    inputSchema: object({ application_id: str("Any of their applications' ids."), email: str("Their email address, when you don't have an id.") }),
    annotations: READ,
    handler: (args, ctx) => privacy.exportApplicantData(ctx.userId, { applicationId: s(args, "application_id"), email: s(args, "email") }),
  },
  {
    name: "delete_applicant_data",
    title: "Delete everything held about one applicant",
    description:
      "PERMANENT. Deletes one person and everything about them in this workspace: every application (archived ones too), answers, files, messages, notes, interviews, scorecards, offers and references. There is no undo and no archive. " +
      "Reach for it when an applicant asks to be deleted, or the person says to remove someone's data. To take someone out of a list without deleting them, use archive_applications instead. " +
      "dry_run defaults to true and only says what would go. Show the person that list, get a plain yes for this person, then call again with dry_run false. Find them by application_id or by email.",
    inputSchema: object({
      application_id: str("Any of their applications' ids."),
      email: str("Their email address, when you don't have an id."),
      dry_run: bool("true (default) lists what would be deleted and deletes nothing. false deletes it for good."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    handler: (args, ctx) =>
      privacy.deleteApplicantData(ctx.userId, { applicationId: s(args, "application_id"), email: s(args, "email") }, args.dry_run !== false),
  },
  {
    name: "daily_brief",
    title: "Daily brief",
    description:
      "Everything that needs the person today, in one read: replies from applicants (when the mailbox reads them), applicants who passed every must-have and are ready for the screening form (suggest drafting the invites; draft only when the person says yes), anyone who withdrew, who applied since yesterday (or since), tier proposals waiting for a decision, applicants in SCREEN who haven't answered their screening form, interviews in the next 48 hours (with how many follow-up questions are still unasked), interviews waiting for the applicant to pick a time, interviews with no scorecard, unsent drafts, references that came in, offers waiting on an answer, requests waiting for the owner's sign-off, hires whose 30, 60 or 90-day check-in is due, and how many applications the retention period deletes in the next 30 days. " +
      "Reach for it for 'what's on today', 'catch me up', 'what needs me'. Lead with what needs a decision or is time-bound; skip empty sections; give times in the person's time zone. Read-only.",
    inputSchema: object({ since: str("Count new things from this moment, ISO 8601. Defaults to 24 hours ago.") }),
    annotations: READ,
    handler: (args, ctx) => brief.dailyBrief(ctx.userId, { since: s(args, "since") }),
  },
  {
    name: "save_probes",
    title: "Save follow-up questions",
    description:
      "Save the questions to ask one applicant on the call, shown on their page as 'Ask on the call'. Read get_application first, then aim each question at an answer that needs a second look: pasted, likely written with AI, thin, or a claim worth testing. " +
      "A good probe asks for a real example only someone who did the work can give ('Walk me through the last time…'). why says what prompted it in a sentence the person can check; it's for them, never the applicant, and it never calls the applicant a cheat. " +
      "With probes it REPLACES the whole list (up to twelve): read the current ones from get_application to keep them. With index and asked or note it changes one question only, e.g. after the call: asked true and a note of what they said.",
    inputSchema: object(
      {
        application_id: str("The application's id."),
        probes: {
          type: "array",
          description: "The whole list, in the order to ask. Each: { about: the question or answer it follows up on, question, why }.",
          items: object({ about: str("Which answer this follows up on."), question: str("The question, in full."), why: str("What prompted it.") }, ["question"]),
        },
        index: num("To change one question: its position, from 0."),
        asked: bool("Mark that question asked (true) or not yet (false)."),
        note: str("What they said, briefly."),
      },
      ["application_id"],
    ),
    annotations: REPLACE,
    handler: async (args, ctx) => {
      const id = need(args, "application_id");
      if (args.probes !== undefined) return { probes: await probes.saveProbes(ctx.userId, id, args.probes) };
      const index = n(args, "index");
      if (index === undefined) throw new UserError("Send probes to save the list, or index with asked or note to change one.");
      return { probes: await probes.markProbe(ctx.userId, id, index, { asked: typeof args.asked === "boolean" ? args.asked : undefined, note: s(args, "note") }) };
    },
  },
  {
    name: "request_reference",
    title: "Request a reference",
    description:
      "Ask one of an applicant's referees four short questions on a personal link: how they know them, what they were best at, what would help them do their best work, and whether they'd work with them again. " +
      "Only for a referee the applicant or the person named; never look one up yourself. Returns the link and a suggested note to the referee. Nothing is sent: send it with the person's mail tool once they say so, or give them the note to send. " +
      "Answers appear in get_application under references and in the daily brief.",
    inputSchema: object(
      {
        application_id: str("The application's id."),
        name: str("The referee's full name."),
        email: str("Their email, if the person has it."),
        relation: str("How they know the applicant, as given: 'manager at Acme, 2022 to 2024'."),
      },
      ["application_id", "name"],
    ),
    annotations: ADD,
    handler: async (args, ctx) => {
      const id = need(args, "application_id");
      const r = await references.requestReference(ctx.userId, id, { name: need(args, "name"), email: s(args, "email"), relation: s(args, "relation") });
      const a = await applications.getApplication(ctx.userId, id);
      const url = `${ctx.baseUrl}${references.referencePath(r.token)}`;
      return {
        id: r.id,
        referee: r.name,
        email: r.email || null,
        link: url,
        note: references.referenceNote({ referee: r.name, candidate: a.candidate.name, job: a.job.title, company: ctx.user.companyName, from: ctx.user.name || ctx.user.companyName, url }),
      };
    },
  },
  {
    name: "close_out_job",
    title: "Close the loop on a role",
    description:
      "When a role is filled or closed, make sure everyone still waiting hears back. Saves one REJECTION draft for every applicant in NEW, SCREEN, INTERVIEW or REJECTED who hasn't already been sent or drafted one; OFFER and HIRED are never touched. " +
      "ALWAYS call with dry_run true first and show the person who it covers and the preview; run it for real only after they say yes. " +
      "subject and body are templates: {first_name}, {name}, {job}, {company}, {at_company} (' at Acme' or nothing) and {from} are filled per applicant. Leave them out for a short, kind default. Don't give a reason, and never mention how answers were typed or pasted. " +
      "move_to_rejected also moves them to REJECTED; close_job also closes the job and every listing. It sends nothing: the drafts wait on each applicant's page until the person says send (then send_message, or their own mail tool and save_message with status SENT).",
    inputSchema: object(
      {
        job_id: str("The job's id."),
        dry_run: bool("true: say who it would cover and show one filled message, saving nothing."),
        subject: str("Subject template."),
        body: str("Message template, plain text."),
        move_to_rejected: bool("Also move each of them to REJECTED."),
        close_job: bool("Also set the job to CLOSED and close its listings."),
      },
      ["job_id"],
    ),
    annotations: ADD,
    handler: (args, ctx) =>
      closeout.closeOutJob(ctx.userId, need(args, "job_id"), {
        dryRun: args.dry_run === true,
        subject: s(args, "subject"),
        body: s(args, "body"),
        moveToRejected: args.move_to_rejected === true,
        closeJob: args.close_job === true,
      }),
  },
  {
    name: "share_applicant",
    title: "Share an applicant",
    description:
      "Turn on or off a read-only link to one applicant, for a co-founder or hiring manager without an account. The page shows their name, the job, the tier and its reason, every answer with how it arrived, and interview scorecards; never their email, phone, notes, messages or files. " +
      "Anyone with the link can see it, so give it only to the people the person names. Turning it off breaks the link for good; turning it on again makes a new one.",
    inputSchema: object({ application_id: str("The application's id."), shared: bool("true for a link, false to turn it off.") }, ["application_id", "shared"]),
    annotations: SET,
    handler: async (args, ctx) => {
      if (typeof args.shared !== "boolean") throw new UserError("shared is true or false.");
      const r = await share.shareApplicant(ctx.userId, need(args, "application_id"), args.shared);
      return { shared: r.shared, link: r.path ? `${ctx.baseUrl}${r.path}` : null };
    },
  },
  {
    name: "update_company",
    title: "Update the company profile and careers page",
    description:
      "The company every public job page shows: its name, a few sentences about it, and its website. Changes only what you send. Write about in plain words from what the person tells you (what you make, who for, how you work), three or four sentences; never invent size, funding or perks. " +
      "careers_slug sets the careers page's address, /careers/<slug>: a public page listing every open job that has a LIVE listing on the careers board, which is also the only kind of apply page search engines and Google for Jobs may index. Ask the person what they want it called; their company name in lowercase is the usual choice. Empty string takes the page down. " +
      "retention_months and privacy_email set what every apply form's privacy notice tells applicants: how long their data is kept after the role closes (default 12; 0 keeps it until someone deletes it) and where to write to see or delete it. Recruited enforces the period itself: once a day it deletes applications whose job closed longer ago than that, except hires, and the daily brief warns 30 days ahead. Ask the person for both rather than choosing; laws differ by country. " +
      "public_address is the address applicants reach this instance at, like https://hire.acme.com: every link Recruited hands out (apply, screening, status, booking, careers, receipts) starts with it. Set it when the person moves to their own domain or says links show the wrong address; only the instance's owner can. Empty string goes back to whatever address the request came in on. " +
      "public_theme sets how every page applicants see looks (apply, careers, screening, status, booking, offer, reference): dark is the default, light, or system to follow the applicant's own device. " +
      "sleep_when_idle, owner only, is for a host that stops a quiet app and starts it on the next request (Serverless on Railway): true pauses the background jobs after four quiet minutes so the host can stop it, which cuts the bill; scheduled sends and interview reminders then go out only once something wakes the instance. Set it only when the person asks to save money or says they turned on sleeping at their host. " +
      "approvals turns the owner's sign-off on or off: while on, a teammate opening a job, extending an offer or adding a hiring-plan line asks the owner first. " +
      "Returns the careers page's full URL once a slug is set, the privacy settings, the public address with a warning if applicants can't use it, and the theme.",
    inputSchema: object({
      company_name: str("The company's name."),
      about: str("A few sentences about the company, plain text."),
      website: str("Full address, starting with https://. Empty string clears it."),
      careers_slug: str("Lowercase letters, numbers and dashes, e.g. 'acme'. Empty string takes the careers page down."),
      retention_months: num("Months to keep an applicant's data after their role closes, 0 to 120. 0 keeps it until deleted."),
      privacy_email: str("The address applicants write to about their data, shown on every apply form. Empty string falls back to the connected mailbox's address, if any."),
      public_address: str("Where applicants reach this instance, e.g. 'https://hire.acme.com'. Empty string clears it. Owner only."),
      public_theme: oneOf(["dark", "light", "system"], "How applicants' pages look. dark is the default; system follows the applicant's device."),
      sleep_when_idle: bool("true lets a host that sleeps idle apps stop this one; false keeps the background jobs running every five minutes. Owner only."),
      approvals: bool("Owner sign-off: true makes a teammate's new job, offer and hiring-plan line wait for the owner's approval (decide_approval) before it opens, goes out or joins the plan. Only when the owner asks."),
    }),
    annotations: SET,
    handler: async (args, ctx) => {
      const u = await users.updateAccount(ctx.userId, {
        companyName: s(args, "company_name"),
        companyAbout: s(args, "about"),
        companyWebsite: s(args, "website"),
        careersSlug: s(args, "careers_slug"),
        publicTheme: s(args, "public_theme"),
      });
      const p = await privacy.setRetention(ctx.userId, { months: n(args, "retention_months"), privacyEmail: s(args, "privacy_email") });
      if (typeof args.approvals === "boolean") await approvals.setApprovals(ctx.userId, args.approvals);
      const addressGiven = s(args, "public_address");
      const address = addressGiven !== undefined ? await settings.setPublicAddress(ctx.person.id, addressGiven) : null;
      const current = address?.publicAddress ?? (await settings.publicAddress());
      const sleep = typeof args.sleep_when_idle === "boolean" ? (await settings.setSleepWhenIdle(ctx.person.id, args.sleep_when_idle)).sleepWhenIdle : await settings.sleepWhenIdle();
      return {
        companyName: u.companyName,
        about: u.companyAbout,
        website: u.companyWebsite,
        careersUrl: u.careersSlug ? `${ctx.baseUrl}${careersPath(u.careersSlug)}` : null,
        /** The same jobs as a job feed (Indeed's XML format), for a board or aggregator that takes one. */
        careersFeedUrl: u.careersSlug ? `${ctx.baseUrl}${careersPath(u.careersSlug)}/feed.xml` : null,
        retentionMonths: p.retentionMonths,
        privacyEmail: p.privacyEmail,
        publicAddress: current,
        publicAddressWarning: settings.addressWarning(current),
        publicTheme: u.publicTheme,
        sleepWhenIdle: sleep,
        approvals: await approvals.approvalsOn(ctx.userId),
      };
    },
  },
  {
    name: "set_spam_check",
    title: "Turn the apply page's spam check on or off",
    description:
      "Cloudflare Turnstile on the public apply pages: a small check above the send button that stops most bots, usually without the applicant doing anything. " +
      "Every apply page already has a hidden trap field and a per-address hourly limit; reach for this when the person says spam or fake applications are still getting through, or asks for a captcha. " +
      "It needs a free Cloudflare account: in the Cloudflare dashboard, Turnstile, add a widget for the domain the apply pages are on, then paste its site key and secret key here. Never invent keys; ask for them. " +
      "Send both keys to turn it on, two empty strings to turn it off, or nothing to see whether it's on. Only the instance's owner can change it. The secret is stored and never shown again, here or in the app.",
    inputSchema: object({
      site_key: str("The widget's site key, from Cloudflare. Empty string turns the check off."),
      secret_key: str("The widget's secret key, from Cloudflare. Empty string turns the check off."),
    }),
    annotations: SET,
    handler: async (args, ctx) => {
      const siteKey = s(args, "site_key");
      const secretKey = s(args, "secret_key");
      if (siteKey === undefined && secretKey === undefined) return settings.spamCheckStatus();
      return settings.setTurnstile(ctx.userId, { siteKey: siteKey ?? "", secretKey: secretKey ?? "" });
    },
  },
  {
    name: "set_google_sign_in",
    title: "Turn Sign in with Google on or off",
    description:
      "Reach for this when the person wants a Continue with Google button on the sign-in page, or asks how people can sign in without a password. " +
      "It signs in existing accounts only, by matching the Google address to an account's email; it never makes an account. (Emailed one-time sign-in links need no setup: the sign-in page offers them once the owner's mailbox is connected.) " +
      "It needs an OAuth client from Google Cloud: APIs and Services, Credentials, Create credentials, OAuth client ID, type Web application, with the redirect URI this tool returns added as an authorized redirect URI. Call it with nothing first to get that URI, then walk the person through it. Never invent keys; ask for them. " +
      "Send both keys to turn it on, two empty strings to turn it off, or nothing to see whether it's on. Only the instance's owner can change it. Returns on, the client ID and the redirect URI; the secret is stored and never shown again.",
    inputSchema: object({
      client_id: str("The OAuth client ID, ending in .apps.googleusercontent.com. Empty string turns it off."),
      client_secret: str("The OAuth client secret from the same client. Empty string turns it off."),
    }),
    annotations: SET,
    handler: async (args, ctx) => {
      const clientId = s(args, "client_id");
      const clientSecret = s(args, "client_secret");
      if (clientId === undefined && clientSecret === undefined) return signIn.googleStatus(ctx.baseUrl);
      return signIn.setGoogleSignIn(ctx.userId, { clientId: clientId ?? "", clientSecret: clientSecret ?? "" }, ctx.baseUrl);
    },
  },
  {
    name: "delete_workspace",
    title: "Delete this whole workspace",
    description:
      "Reach for this only when the person says they want to delete their Recruited workspace or account, close it down, or start over from nothing. Owner only. " +
      "It deletes, for good and with no undo, every job, listing, form, applicant, answer, file, message, interview and offer, the owner's account and every teammate's account, and ends this connection. Apply links stop working. On an instance left with nobody on it, the first-run setup screen comes back with a new code in the server log. " +
      "Always call it first with dry_run true: that returns what would go and the exact text confirm needs (the company name, or the owner's email when there is none). Tell the person the counts, suggest export_workspace or Settings, Advanced, Download a backup first, and only then call it again with confirm set to what they typed. Never fill confirm in yourself without their go-ahead.",
    inputSchema: object({
      dry_run: bool("true: say what would be deleted and what confirm needs, deleting nothing."),
      confirm: str("The company name (or owner's email) exactly as dry_run gave it, typed by the person."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    handler: (args, ctx) => users.deleteWorkspace(ctx.userId, { dryRun: args.dry_run === true, confirm: s(args, "confirm") }),
  },
  {
    name: "instance_health",
    title: "Check this Recruited instance's health",
    description:
      "Reach for this when something in Recruited failed, looks slow or looks wrong, or the person asks whether their instance is healthy. Owner only. " +
      "Returns whether the database answers and how fast, the latest migration applied, account, job and application totals, whether the spam check is on, " +
      "the errors the server caught: how many in the last seven days and the newest twenty, each with where it happened, the message and when, and when the last error alert email went out (20 or more errors in an hour mails the owner, at most once a day), " +
      "and when each background job last ran, " +
      "and slow database queries: how many took 500 ms or more in the last seven days and the ten slowest, as SQL with placeholders (never the values). A few slow queries on a big workspace are normal; many on the same statement are worth reporting as an issue. " +
      "Also `usage`: this app's memory, the database's size, applicants' files, the twenty biggest workspaces by files (company, counts and bytes only) and an estimated monthly cost at Railway's rates, which is an estimate to quote as one; the host's own usage page is the real figure. And whether sleep when idle is on. " +
      "Read-only. Explain an error in plain words and say what the person can do; don't guess at causes the message doesn't support.",
    inputSchema: object({}),
    annotations: READ,
    handler: (_args, ctx) => system.instanceHealth(ctx.userId),
  },
  {
    name: "export_workspace",
    title: "Export the whole workspace",
    description:
      "Reach for this when the person wants a backup, wants to move Recruited to another host, or asks whether they can get all their data out. Owner only. " +
      "Returns every job, listing, form, applicant, answer (with how it arrived), note, message, interview, scorecard, offer and reference as one document that import_workspace takes back, with counts per kind and `excluded`, which names what a backup never carries (credentials such as connection URLs and the mailbox password, teammates' accounts, archived records). " +
      "Uploaded files come out as names and sizes without their bytes, to keep the document small: tell the person the full backup with files is Settings, Advanced, Download a backup. counts_only returns just the counts. Read-only.",
    inputSchema: object({ counts_only: bool("true: only the counts and what's excluded, with no records.") }),
    annotations: READ,
    handler: async (args, ctx) => {
      const doc = await transfer.exportWorkspace(ctx.userId);
      return args.counts_only === true ? { ...doc, data: {} } : doc;
    },
  },
  {
    name: "import_workspace",
    title: "Restore a workspace export",
    description:
      "Put back a document export_workspace (or Settings, Advanced, Download a backup) wrote. Owner only. It goes into an EMPTY workspace only: if this one has any job, it refuses, so nothing is ever overwritten or doubled. " +
      "Public links keep their address when it's free on this instance, so apply links already posted on boards keep working after a move; one that's taken gets a new address, counted in newAddresses. Teammates, the Claude connection and the mailbox aren't in a backup; say they need inviting and connecting again. " +
      "ALWAYS run it with dry_run true first and read the report back (created per kind, newAddresses, filesMissing for files the document didn't carry), then run it for real.",
    inputSchema: object(
      {
        document: { type: "object", description: "The whole export document, exactly as it was written.", additionalProperties: true },
        dry_run: bool("true: check the file and count what would be written, writing nothing. Do this first."),
      },
      ["document"],
    ),
    annotations: ADD,
    handler: async (args, ctx) => transfer.importWorkspace(ctx.userId, args.document, { dryRun: args.dry_run === true }),
  },
  {
    name: "set_offsite_backup",
    title: "Back the workspace up to a bucket every night",
    description:
      "Reach for this when the person wants backups that don't live on the same host as Recruited, or asks whether their data is safe if the server dies. Owner only. " +
      "Every 24 hours it uploads the same file as Settings, Advanced, Download a backup (files included) to an S3-compatible bucket they own: AWS S3, Cloudflare R2, Backblaze B2 or MinIO. import_workspace restores it into an empty workspace. " +
      "With no arguments it shows what's set (never the secret), when it last ran, the last file and any error. " +
      "To set it: endpoint (https; for R2 https://<account id>.r2.cloudflarestorage.com, for AWS https://s3.<region>.amazonaws.com, for B2 https://s3.<region>.backblazeb2.com), bucket, region (auto for R2, else the bucket's region), access_key_id and secret_access_key, and optionally prefix. Ask for every value; never guess one. " +
      "A secret typed into a conversation stays in its history, so offer Settings, Advanced as the place to type it; send it here only if they prefer. " +
      "It uploads a small test file before saving and saves nothing if the bucket refuses. run_now: true uploads a backup straight away. remove: true stops the backups and leaves the files already in the bucket. " +
      "Recruited never deletes from the bucket; suggest a lifecycle rule there that expires old backups after 30 days.",
    inputSchema: object({
      endpoint: str("The bucket service's https address, without the bucket name."),
      region: str("The bucket's region, e.g. us-east-1. auto for Cloudflare R2."),
      bucket: str("The bucket's name."),
      prefix: str("A folder inside the bucket, e.g. recruited/. Leave out for the root."),
      access_key_id: str("The access key id of a key that may write to the bucket."),
      secret_access_key: str("Its secret. Leave out to keep the saved one when changing other settings."),
      run_now: bool("true uploads a backup now, after saving any settings given."),
      remove: bool("true stops the nightly backup. Files already uploaded stay in the bucket."),
    }),
    annotations: SET,
    handler: async (args, ctx) => {
      if (args.remove === true) return offsite.removeOffsiteBackup(ctx.userId);
      let out = undefined as Awaited<ReturnType<typeof offsite.getOffsiteBackup>> | undefined;
      if (s(args, "endpoint") !== undefined)
        out = await offsite.setOffsiteBackup(ctx.userId, {
          endpoint: need(args, "endpoint"),
          region: s(args, "region"),
          bucket: need(args, "bucket"),
          prefix: s(args, "prefix"),
          accessKeyId: need(args, "access_key_id"),
          secretAccessKey: s(args, "secret_access_key"),
        });
      if (args.run_now === true) out = await offsite.runOffsiteBackup(ctx.userId);
      return out ?? offsite.getOffsiteBackup(ctx.userId);
    },
  },
  {
    name: "get_password_reset_link",
    title: "Get a link to reset the password",
    description:
      "Reach for this when the person can't sign in to the Recruited app: they forgot their password. " +
      "Returns a one-time link for the account this connection belongs to, and only that account. It works once, for an hour; setting a new password through it signs every browser out. " +
      "Give the person the link and nothing else; don't post it anywhere shared, because whoever opens it can set the password. Nothing is emailed.",
    inputSchema: object({}),
    annotations: ADD,
    handler: async (_args, ctx) => {
      const r = await users.resetLinkFor(ctx.person.id);
      return { url: `${ctx.baseUrl}${users.resetPath(r.token)}`, account: ctx.person.email, validForMinutes: r.minutes };
    },
  },
  {
    name: "load_sample_workspace",
    title: "Load the sample workspace",
    description:
      "Fill the workspace with a made-up role, 'Customer Support Specialist (sample)', so the person can see how Recruited works before posting a real one: listings on two boards, six applicants whose answers arrived in different ways, tier proposals, an interview with a scorecard, one waiting for a time to be picked, follow-up questions and a draft. " +
      "Offer it when the workspace is empty and the person wants to look around. Everything it makes is marked as sample; wipe_sample_workspace removes exactly that.",
    inputSchema: object({}),
    annotations: ADD,
    handler: (_args, ctx) => sample.loadSampleWorkspace(ctx.userId),
  },
  {
    name: "wipe_sample_workspace",
    title: "Remove the sample workspace",
    description: "Delete the sample role and its made-up applicants, and nothing else. Real jobs and applicants are never touched. Permanent: say so and get a yes first.",
    inputSchema: object({}),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    handler: (_args, ctx) => sample.wipeSampleWorkspace(ctx.userId),
  },
  {
    name: "list_team",
    title: "List the team",
    description:
      "Who works in this workspace and in what role: the owner, every teammate (with a hiring manager's jobs) and every invite not yet accepted. " +
      "Reach for it for 'who's on the team', before invite_teammate or update_teammate, and for the ids schedule_interview's member_ids takes. " +
        "Also says who has two-factor sign-in on and whether the workspace requires it. No tool changes either: send the person to Settings, Account for their own, or Settings, Team for the workspace's rule. Read-only.",
    inputSchema: object({}),
    annotations: READ,
    handler: async (_args, ctx) => ({ you: { id: ctx.person.id, role: ctx.seat.role }, ...(await team.listTeam(ctx.userId)) }),
  },
  {
    name: "invite_teammate",
    title: "Invite a teammate",
    description:
      "Make a one-time link for someone to join this workspace with a role. Owner only. Roles: " +
      MEMBER_ROLES.map((r) => `${r}: ${ROLE_SUMMARY[r]}`).join(" ") +
      " Ask the person which role and, for a hiring manager, which jobs (ids from list_jobs); don't choose for them. " +
      "Sends nothing: give the person the link to pass on. It works once, for 7 days, and the teammate sets their own name and password through it; inviting the same address again replaces the link. " +
      "Each teammate then connects their own assistant from their own Settings, and that connection reaches only what their role does.",
    inputSchema: object(
      {
        email: str("The teammate's email address. It becomes their sign-in."),
        name: str("Their name, if the person said it."),
        role: oneOf(MEMBER_ROLES, "RECRUITER, HIRING_MANAGER or INTERVIEWER."),
        job_ids: { type: "array", items: { type: "string" }, description: "HIRING_MANAGER only: the jobs they see, ids from list_jobs. At least one." },
      },
      ["email", "role"],
    ),
    annotations: ADD,
    handler: async (args, ctx) => {
      const i = await team.inviteTeammate(ctx.userId, { email: need(args, "email"), name: s(args, "name"), role: need(args, "role"), jobIds: list(args, "job_ids") });
      return { email: i.email, role: i.role, link: `${ctx.baseUrl}${i.path}`, validForDays: i.days };
    },
  },
  {
    name: "update_teammate",
    title: "Change or remove a teammate",
    description:
      "Change a teammate's role or a hiring manager's jobs, remove a teammate, or withdraw an invite. Owner only. Ids come from list_team. " +
      "job_ids REPLACES a hiring manager's jobs: send the whole list. " +
      "remove deletes the teammate's account at once: they're signed out and their assistant's connection stops working. What they wrote (notes, scorecards) stays in the workspace. Say who will lose access and get a yes first.",
    inputSchema: object({
      teammate_id: str("The teammate's id, from list_team's members."),
      invite_id: str("An open invite's id, from list_team's invites, to withdraw it."),
      role: oneOf(MEMBER_ROLES, "Their new role."),
      job_ids: { type: "array", items: { type: "string" }, description: "HIRING_MANAGER only: every job they should see, replacing the list." },
      remove: bool("true removes the teammate (or withdraws the invite)."),
    }),
    annotations: REPLACE,
    handler: async (args, ctx) => {
      const inviteId = s(args, "invite_id");
      if (inviteId) {
        await team.revokeInvite(ctx.userId, inviteId);
        return { withdrawn: inviteId };
      }
      return team.updateTeammate(ctx.userId, need(args, "teammate_id"), { role: s(args, "role"), jobIds: list(args, "job_ids"), remove: args.remove === true });
    },
  },
];

/**
 * A handler that returns { [MCP_CONTENT]: [...] } hands the transport MCP
 * content blocks as they are (an image, a document) instead of JSON text.
 */
export const MCP_CONTENT = "__mcpContent";

export const toolsByName = new Map(TOOLS.map((t) => [t.name, t]));

// ---------------------------------------------------------------------------
// Prompts: multi-step jobs composed of the tools above
// ---------------------------------------------------------------------------

export type McpPrompt = {
  name: string;
  title: string;
  description: string;
  arguments: { name: string; description: string; required?: boolean }[];
  render: (args: Record<string, string>) => string;
};

export const PROMPTS: McpPrompt[] = [
  {
    name: "morning_brief",
    title: "Morning brief",
    description: "What needs you today across every role, in order of what's time-bound, with a suggested next step for each.",
    arguments: [],
    render: () => `Give me my hiring brief for today.

1. daily_brief.
2. Start with anything time-bound: interviews in the next 48 hours (time in my time zone, and whether there are follow-up questions to ask), offers waiting on an answer, interviews still waiting for the applicant to pick a time.
3. Then decisions only I can make: tier proposals to accept, scorecards to write, drafts to send.
4. Then what's new: applicants since yesterday, screening forms not answered, references that came in.
5. One line each, with a suggested next step I can say yes to. Skip anything empty. If nothing needs me, say so in one sentence.`,
  },
  {
    name: "prepare_for_call",
    title: "Prepare for a call",
    description: "Read one applicant whole and write the follow-up questions to ask, aimed at the answers that need a second look.",
    arguments: [{ name: "applicant", description: "Their name, or the application's id.", required: true }],
    render: (a) => `Get me ready for my call with ${a.applicant}.

1. Find them with list_applications if I gave a name, then get_application.
2. Summarise in four lines: who they are, what stands out, where the panel stands, and anything still unknown.
3. Write three to six follow-up questions and save them with save_probes. Aim them at answers that were pasted, likely written with AI, thin, or make a claim worth testing. Each asks for a real example only someone who did the work could give. Say why for each, as observation ("pasted after a minute away"), never as an accusation.
4. Show me the questions. After the call I'll tell you how it went; then mark each one asked with a note, and record_scorecard from what I say.`,
  },
  {
    name: "post_a_role",
    title: "Post a role everywhere",
    description: "From a rough description to a job, an application form and a listing for each board, ready to paste.",
    arguments: [
      { name: "role", description: "What you're hiring for, in your own words.", required: true },
      { name: "boards", description: "Which boards, e.g. 'linkedin, onlinejobs_ph'. Leave empty to be asked." },
    ],
    render: (a) => `I want to hire for this role: ${a.role}
${a.boards ? `Post it on: ${a.boards}.` : "Ask me which boards to post on, and suggest some from get_board_guide."}

Do this in order, and stop to ask whenever you'd otherwise have to invent something (pay, hours, must-haves):
1. create_job with a full markdown description.
2. set_application_form: three to six questions, one or two yes_no knockouts for true must-haves, one open long_text question that only someone who read the post can answer.
3. For each board: get_board_guide, then create_listing written for that board's reader. Fix any warnings with update_listing.
4. Show me each listing's paste text and where to post it. Remind me to tell you when it's live so you can mark it LIVE.`,
  },
  {
    name: "review_applicants",
    title: "Review new applicants",
    description: "Read everyone waiting in NEW for a job, propose a tier and rank for each, and suggest who to screen.",
    arguments: [{ name: "job", description: "The role's title or id.", required: true }],
    render: (a) => `Review the applicants waiting in NEW for "${a.job}".

1. Find the job with list_jobs, then list_applications with stage NEW.
2. get_job for the rubric (if it has none, ask me what makes an A before ranking), then get_application for each.
3. rank_applicants with every one of them, strongest first, each with a reason I can check.
4. Report in a table: rank, name, proposed tier, met must-haves, the one thing that stands out, how the written answers arrived, and your suggestion (screen, hold, decline).
5. Describe provenance as observation: "pasted", "typed", "likely written with AI". It's a reason to ask a follow-up question, never a reason on its own to rank someone lower.
6. Don't move anyone or decide a tier until I say which suggestions to take.`,
  },
  {
    name: "message_applicants",
    title: "Message applicants",
    description: "Draft one kind of message (screening invite, interview invite, rejection) for a group of applicants, each written to them, for you to review and send.",
    arguments: [
      { name: "job", description: "The role's title or id.", required: true },
      { name: "who", description: "Who to write to, e.g. 'A-tier in NEW', 'everyone rejected this week'.", required: true },
      { name: "kind", description: "screening invite, interview invite, rejection, offer or other.", required: true },
    ],
    render: (a) => `Draft a ${a.kind} for ${a.who} applying to "${a.job}".

1. Find the job with list_jobs, then the applicants with list_applications. Show me the list and wait for me to confirm it before writing anything.
2. prep_message for one of them, and write the message following its guidance, using their first name and, for a screening invite, their own screening link. Ask me once for anything the guidance needs that I haven't given you (a deadline, interview times, who they'll meet); never fill it in yourself.
3. If the same words fit everyone, draft_messages with the placeholders, dry run first, and show me the preview; once I say yes, save them. If something differs per person, prep_message and save_message each one as a DRAFT instead.
4. Show me one in full and the rest as a list. Send only after I say so: send_message with message_ids if a mailbox is connected, or my mail connector and then save_message each with status SENT. Otherwise tell me they're waiting on each applicant's page under Messages.
5. Don't move anyone's stage unless I ask.`,
  },
];

export const promptsByName = new Map(PROMPTS.map((p) => [p.name, p]));

// ---------------------------------------------------------------------------
// Links to screens
// ---------------------------------------------------------------------------

const JOB_SCREEN = new Set(["list_jobs", "get_job", "create_job", "update_job"]);
const APPLICATION_SCREEN = new Set(["get_application", "add_applicant"]);
const INTERVIEW_SCREEN = new Set(["schedule_interview", "list_interviews", "record_scorecard", "get_scorecard_link"]);

/**
 * Every answer that is about a job, an applicant or an interview carries a
 * `screen`: the page in Recruited where the person can see it, so Claude can
 * hand them a link instead of describing where to click. Applicants in a list
 * (`applications`, `people`) each get their own. Added in one place, after the
 * handler, so a new tool gets links by taking job_id or application_id.
 */
export function withScreens(name: string, args: Json, result: unknown, base: string, interviewer = false): unknown {
  const job = (id: unknown) => (typeof id === "string" ? `${base}/jobs/${id}` : undefined);
  const app = (id: unknown) => (typeof id === "string" ? `${base}/applications/${id}` : undefined);
  const tag = (o: unknown, url: string | undefined) =>
    url && o && typeof o === "object" && !Array.isArray(o) && !("screen" in o) ? { ...(o as Json), screen: url } : o;
  if (Array.isArray(result)) return JOB_SCREEN.has(name) ? result.map((o) => tag(o, job((o as Json)?.id))) : result;
  if (!result || typeof result !== "object") return result;
  const r = { ...(result as Json) };
  for (const key of ["applications", "people"])
    if (Array.isArray(r[key])) r[key] = (r[key] as Json[]).map((o) => tag(o, app(o?.applicationId ?? o?.id)));
  const top = JOB_SCREEN.has(name)
    ? job(r.id)
    : APPLICATION_SCREEN.has(name)
      ? app(r.id)
      : INTERVIEW_SCREEN.has(name)
        ? // Only an interviewer has the Interviews page; everyone else sees an interview on its applicant's page.
          interviewer
          ? `${base}/interviews`
          : (app(r.applicationId) ?? app(args.application_id) ?? job(args.job_id) ?? `${base}/jobs`)
        : app(args.application_id) ?? job(args.job_id) ?? job(r.jobId);
  return tag(r, top);
}
