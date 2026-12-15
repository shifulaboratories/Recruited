/**
 * Links to screens. Every answer about a job, an applicant, an interview or a
 * setting carries `screen`: the page in Recruited where the person can see it,
 * so Claude can hand them a link instead of describing where to click.
 * Applicants in a list (`applications`, `people`, `applicants`) and rows of a
 * list of jobs or interviews each get their own.
 *
 * Added in one place, after the handler (src/lib/mcp/handler.ts), so a new tool
 * gets links by taking job_id or application_id, or by a line in SCREEN_OF.
 * Pure, so tools/rules.test.mjs pins it. A handler that already set `screen`
 * keeps its own.
 */

type Json = Record<string, unknown>;

/** Tools whose answer is one page that isn't named by an id: Settings' tabs, the interviews list, Jobs. */
export const SCREEN_OF: Record<string, string> = {
  list_interviews: "/interviews",
  schedule_interview: "/interviews",
  record_scorecard: "/interviews",
  get_scorecard_link: "/interviews",
  daily_brief: "/jobs",
  hiring_plan: "/jobs",
  decide_approval: "/jobs",
  load_sample_workspace: "/jobs",
  wipe_sample_workspace: "/jobs",
  update_company: "/settings?tab=company",
  set_mailbox: "/settings?tab=mailbox",
  set_text_messaging: "/settings?tab=mailbox",
  set_webhooks: "/settings?tab=mailbox",
  save_message_template: "/settings?tab=templates",
  list_team: "/settings?tab=team",
  invite_teammate: "/settings?tab=team",
  update_teammate: "/settings?tab=team",
  set_brief_email: "/settings?tab=account",
  set_spam_check: "/settings?tab=advanced",
  set_google_sign_in: "/settings?tab=advanced",
  set_offsite_backup: "/settings?tab=advanced",
  export_workspace: "/settings?tab=advanced",
  import_workspace: "/settings?tab=advanced",
  instance_health: "/settings?tab=health",
};

/** Tools whose answer is a job, by its own id. */
const JOB_RESULT = new Set(["list_jobs", "get_job", "create_job", "update_job"]);
/** Tools whose answer is an application, by its own id. */
const APPLICATION_RESULT = new Set(["get_application", "set_tier"]);
/** Keys under which an answer lists applicants. */
const APPLICANT_LISTS = ["applications", "people", "applicants"];

/** list_applications' filters as the Applicants screen's query string, so the link opens the same list. */
function applicantsQuery(args: Json) {
  const q = new URLSearchParams();
  const put = (k: string, v: unknown) => typeof v === "string" && v && q.set(k, v);
  put("job", args.job_id);
  put("stage", typeof args.stage === "string" ? args.stage.toUpperCase() : undefined);
  put("tier", typeof args.tier === "string" ? args.tier.toUpperCase() : undefined);
  put("q", args.search);
  if (typeof args.qualified === "boolean") q.set("met", args.qualified ? "yes" : "no");
  if (args.sort === "newest") q.set("sort", "newest");
  const s = q.toString();
  return `/applications${s ? `?${s}` : ""}`;
}

/**
 * `interviewer` says whether the person asking is an interviewer: only they have
 * the Interviews page (everyone else is sent on to Jobs), so for anyone else an
 * interview's link is its applicant's page, where the interview is shown.
 */
export function withScreens(name: string, args: Json, result: unknown, base: string, interviewer = false): unknown {
  const job = (id: unknown) => (typeof id === "string" && id ? `${base}/jobs/${id}` : undefined);
  const app = (id: unknown) => (typeof id === "string" && id ? `${base}/applications/${id}` : undefined);
  const isObj = (o: unknown): o is Json => !!o && typeof o === "object" && !Array.isArray(o);
  const tag = (o: unknown, url: string | undefined) => (url && isObj(o) && !("screen" in o) ? { ...o, screen: url } : o);
  /** A row in a list: a job's own page for job lists, otherwise the applicant it's about. */
  const row = (o: unknown) => (isObj(o) ? tag(o, JOB_RESULT.has(name) ? job(o.id) : app(o.applicationId)) : o);

  if (Array.isArray(result)) return result.map(row);
  if (!isObj(result)) return result;
  const r: Json = { ...result };
  for (const key of APPLICANT_LISTS) if (Array.isArray(r[key])) r[key] = (r[key] as unknown[]).map((o) => (isObj(o) ? tag(o, app(o.applicationId ?? o.id)) : o));

  const top =
    name === "list_applications"
      ? `${base}${applicantsQuery(args)}`
      : JOB_RESULT.has(name)
        ? job(r.id)
        : APPLICATION_RESULT.has(name)
          ? app(r.id)
          : SCREEN_OF[name] === "/interviews" && !interviewer
            ? (app(r.applicationId) ?? app(args.application_id) ?? `${base}/jobs`)
            : SCREEN_OF[name]
              ? `${base}${SCREEN_OF[name]}`
            : (app(args.application_id) ?? app(r.applicationId) ?? job(args.job_id) ?? job(r.jobId));
  return tag(r, top);
}
