/**
 * Writes the tool reference in docs/tools/ from the tools array, so the manual
 * can't drift from what tools/list serves. Ported in spirit from Hired's
 * script, but it loads tools.ts through jiti, as the probe and the eval do, so
 * the schemas are the real objects rather than text parsed out of the file.
 *
 *   node tools/gen-tool-docs.mjs           # rewrite docs/tools/*.mdx
 *   node tools/gen-tool-docs.mjs --check   # fail if a page is stale (in the gate)
 *
 * Every tool belongs to exactly one area below. A new tool that isn't placed,
 * or a name here that no longer exists, fails both modes, so adding a tool
 * means deciding where it is documented. The pages are generated whole: edit
 * the area intros here, and the descriptions in src/lib/mcp/tools.ts.
 *
 * It also checks the one hand-carried count in README.md ("N MCP tools and M
 * prompts"), because that is the number a newcomer reads first.
 */
import { createJiti } from "jiti";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.env.DATABASE_URL ??= "postgresql://docs:docs@localhost:5432/docs_never_connects";
const jiti = createJiti(import.meta.url, { alias: { "@": path.join(root, "src") }, interopDefault: true });
const { TOOLS, PROMPTS } = await jiti.import(path.join(root, "src/lib/mcp/tools.ts"));
const { SCOPED_TOOLS, OWNER_TOOLS } = await jiti.import(path.join(root, "src/lib/team.ts"));
const CHECK = process.argv.includes("--check");

const AREAS = [
  {
    slug: "jobs",
    title: "Jobs and listings",
    icon: "briefcase",
    intro:
      "A job is the role; a listing is one post of it on one board, with its own apply link. Claude reads a board's guide before writing for it, and the listing is checked against that guide when it's saved. The reports compare listings on applicants who met the must-haves, and the whole funnel on how far people get.",
    tools: ["get_board_guide", "list_jobs", "get_job", "create_job", "update_job", "create_listing", "get_listing", "update_listing", "listing_report", "hiring_report", "demographics_report", "close_out_job", "hiring_plan", "decide_approval"],
  },
  {
    slug: "forms",
    title: "Forms",
    icon: "list-check",
    intro:
      "Each job has one application form, and any number of screening forms sent to a shortlisted applicant on a personal link. The question format is shared by the database, the public form and these tools. Writing a form replaces every question, so read it first.",
    tools: ["set_application_form", "get_form", "question_bank", "update_form", "create_screening_form", "get_screening_link"],
  },
  {
    slug: "applicants",
    title: "Applicants",
    icon: "users",
    intro:
      "Everyone who applied, with their answers and how each written answer arrived. Ranking proposes; a person decides. Nothing here declines anyone by itself.",
    tools: ["daily_brief", "list_applications", "get_application", "read_upload", "rank_applicants", "set_tier", "move_stage", "archive_applications", "snooze_applicants", "add_note", "add_applicant", "talent_pool", "merge_applicants", "import_applicants", "share_applicant"],
  },
  {
    slug: "interviews",
    title: "Interviews, references and offers",
    icon: "calendar",
    intro:
      "Rounds with times and who the applicant meets, a scorecard per interviewer, the follow-up questions worth asking, references on a link, and offers kept as versions.",
    tools: ["schedule_interview", "list_interviews", "get_scorecard_link", "record_scorecard", "debrief", "save_probes", "request_reference", "record_offer", "record_check_in"],
  },
  {
    slug: "messages",
    title: "Messages",
    icon: "envelope",
    intro:
      "Everything sent to an applicant starts as a draft a person reads. Mail goes from your own mailbox when you connect one, and only when you say send.",
    tools: ["prep_message", "save_message", "draft_messages", "save_message_template", "send_message", "set_mailbox", "set_text_messaging", "set_brief_email", "set_webhooks"],
  },
  {
    slug: "privacy",
    title: "Data requests",
    icon: "shield",
    intro: "An applicant's copy of everything held about them, and deletion on request. These are the only reads that include archived records, because a request covers everything still stored.",
    tools: ["export_applicant_data", "delete_applicant_data"],
  },
  {
    slug: "workspace",
    title: "Workspace and team",
    icon: "gear",
    intro: "The company, the team, the instance's health, a backup you can carry to another host, and the sample workspace.",
    tools: [
      "update_company",
      "list_team",
      "invite_teammate",
      "update_teammate",
      "set_spam_check",
      "set_google_sign_in",
      "instance_health",
      "get_password_reset_link",
      "export_workspace",
      "import_workspace",
      "delete_workspace",
      "set_offsite_backup",
      "load_sample_workspace",
      "wipe_sample_workspace",
    ],
  },
];

// --- Every tool placed once, every placed name real -------------------------
const placed = AREAS.flatMap((a) => a.tools);
const names = new Set(TOOLS.map((t) => t.name));
const problems = [
  ...TOOLS.filter((t) => !placed.includes(t.name)).map((t) => `${t.name} is in no area; add it to AREAS in tools/gen-tool-docs.mjs`),
  ...placed.filter((n) => !names.has(n)).map((n) => `${n} is in AREAS but not in the tools array`),
  ...placed.filter((n, i) => placed.indexOf(n) !== i).map((n) => `${n} is in two areas`),
];

// --- Rendering ---------------------------------------------------------------
/** Text that is safe in MDX prose and table cells. */
const mdx = (s) =>
  String(s ?? "")
    .replace(/\s*\n\s*/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\{/g, "&#123;")
    .replace(/\}/g, "&#125;")
    .trim();

function typeOf(s) {
  if (!s) return "";
  if (s.enum) return s.enum.map((v) => `\`${v}\``).join(", ");
  if (s.type === "array") return `array of ${s.items?.enum ? "one of " + s.items.enum.map((v) => `\`${v}\``).join(", ") : (s.items?.type ?? "any")}`;
  return Array.isArray(s.type) ? s.type.join(" or ") : (s.type ?? "any");
}

function rows(props, required, prefix = "") {
  const out = [];
  for (const [k, s] of Object.entries(props ?? {})) {
    const name = prefix + k;
    out.push(`| \`${name}\` | ${mdx(typeOf(s))} | ${required?.includes(k) ? "yes" : ""} | ${mdx(s.description)} |`);
    if (s.type === "array" && s.items?.properties) out.push(...rows(s.items.properties, s.items.required, `${name}[].`));
    if (s.type === "object" && s.properties) out.push(...rows(s.properties, s.required, `${name}.`));
  }
  return out;
}

function whoGets(name) {
  if (OWNER_TOOLS.includes(name)) return "The owner";
  const roles = ["The owner", "recruiters"];
  if (SCOPED_TOOLS.HIRING_MANAGER.includes(name)) roles.push("hiring managers");
  if (SCOPED_TOOLS.INTERVIEWER.includes(name)) roles.push("interviewers");
  return roles.length === 2 ? "The owner and recruiters" : roles.slice(0, -1).join(", ") + " and " + roles.at(-1);
}

function kind(a) {
  if (a.readOnlyHint) return "Reads only";
  if (a.destructiveHint) return "Deletes or overwrites";
  return a.idempotentHint ? "Saves; the same call twice changes nothing more" : "Saves";
}

const HEAD = "{/* Generated by tools/gen-tool-docs.mjs from src/lib/mcp/tools.ts. Edit there, then run it. */}";

function areaPage(area) {
  const tools = area.tools.map((n) => TOOLS.find((t) => t.name === n));
  const n = tools.length;
  const parts = [
    "---",
    `title: "${area.title}"`,
    `description: "${n} tool${n === 1 ? "" : "s"}. ${area.intro.split(". ")[0].replace(/"/g, "'")}."`,
    `icon: "${area.icon}"`,
    "---",
    "",
    HEAD,
    "",
    mdx(area.intro),
    "",
  ];
  for (const t of tools) {
    const props = t.inputSchema?.properties ?? {};
    parts.push(`### \`${t.name}\``, "", `**${mdx(t.title)}.** ${kind(t.annotations)}. ${whoGets(t.name)} can call it.`, "", mdx(t.description), "");
    if (Object.keys(props).length) parts.push("| Argument | Type | Required | What it is |", "| --- | --- | --- | --- |", ...rows(props, t.inputSchema.required), "");
    else parts.push("It takes no arguments.", "");
  }
  return parts.join("\n");
}

function overviewPage() {
  const narrow = (role) => TOOLS.filter((t) => SCOPED_TOOLS[role].includes(t.name)).length;
  return [
    "---",
    'title: "Every tool"',
    'sidebarTitle: "Overview"',
    `description: "${TOOLS.length} tools and ${PROMPTS.length} prompts, generated from the definitions the server sends."`,
    'icon: "wrench"',
    "---",
    "",
    HEAD,
    "",
    `Once Claude is [connected](/connect), it sees these tools. The pages in this section are generated from the same definitions the server sends, so what you read here is what Claude reads. Each tool says whether it only reads or saves something, and which roles can call it. A tool a role can't call is hidden from that role's list, not just refused.`,
    "",
    "| Role | Tools it sees |",
    "| --- | --- |",
    `| Owner | ${TOOLS.length} |`,
    `| Recruiter | ${TOOLS.length - OWNER_TOOLS.filter((n) => names.has(n)).length} |`,
    `| Hiring manager | ${narrow("HIRING_MANAGER")} |`,
    `| Interviewer | ${narrow("INTERVIEWER")} |`,
    "",
    "<CardGroup cols={2}>",
    ...AREAS.map((a) => `  <Card title="${a.title}" icon="${a.icon}" href="/tools/${a.slug}">${a.tools.length} tools</Card>`),
    "</CardGroup>",
    "",
    "## Prompts",
    "",
    "Prompts are ready-made requests that chain several tools. In Claude they show up in the connector's menu, so you pick one rather than typing it.",
    "",
    "| Prompt | What it does | Asks for |",
    "| --- | --- | --- |",
    ...PROMPTS.map((p) => `| \`${p.name}\` | ${mdx(p.description)} | ${p.arguments.length ? p.arguments.map((a) => `\`${a.name}\`${a.required ? "" : " (optional)"}`).join(", ") : "nothing"} |`),
    "",
  ].join("\n");
}

const pages = new Map([[path.join(root, "docs/tools/overview.mdx"), overviewPage()], ...AREAS.map((a) => [path.join(root, `docs/tools/${a.slug}.mdx`), areaPage(a)])]);

// The README carries the count by hand, in one sentence.
const readme = readFileSync(path.join(root, "README.md"), "utf8");
const stated = readme.match(/\*\*(\d+) MCP tools and (\d+) prompts\*\*/);
if (!stated) problems.push('README.md no longer says "**N MCP tools and M prompts**"; put the count back or change this check');
else if (+stated[1] !== TOOLS.length || +stated[2] !== PROMPTS.length)
  problems.push(`README.md says ${stated[1]} tools and ${stated[2]} prompts; there are ${TOOLS.length} and ${PROMPTS.length}`);

if (CHECK) {
  for (const [file, text] of pages) if (!existsSync(file) || readFileSync(file, "utf8") !== text) problems.push(`${path.relative(root, file)} is stale; run node tools/gen-tool-docs.mjs`);
} else {
  mkdirSync(path.join(root, "docs/tools"), { recursive: true });
  for (const [file, text] of pages) writeFileSync(file, text);
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`${CHECK ? "Checked" : "Wrote"} ${pages.size} pages: ${TOOLS.length} tools in ${AREAS.length} areas, ${PROMPTS.length} prompts.`);
