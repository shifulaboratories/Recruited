/**
 * The guarantees only a real database can show, run against one.
 *
 *   DATABASE_URL=postgresql://…/recruited_probe npm run probe
 *
 * tools/rules.test.mjs pins the pure rules (boards, forms, provenance). This
 * pins what their CALLERS do with them, ported from Hired's probe:
 *
 *   - every tool in TOOLS runs at least once against real rows, and the run
 *     fails if a tool has no case here, so a new tool can't ship unexercised;
 *   - one workspace can't read or write another's rows through any tool that
 *     takes an id;
 *   - archived jobs and applications drop out of every read;
 *   - the public apply page records provenance, marks knockouts without
 *     declining anyone, and refuses a second application;
 *   - mail goes only from a connected mailbox, to the applicant on file: the
 *     receipt once per application, a draft only through send_message, and
 *     never past the daily limit (against a fake SMTP server in this file);
 *   - an applicant's status page never says closed before they were told,
 *     and shows no tier, note, answer or contact detail;
 *   - an applicant's data comes out whole and is deleted whole, on request
 *     or when the retention period runs out, and hires are kept;
 *   - a teammate joins by a one-time invite, works in the owner's workspace,
 *     and their own connection lists and reaches only what their role does:
 *     a hiring manager their jobs, an interviewer the interviews they're on;
 *   - the MCP transport lists every tool and renders every prompt.
 *
 * It REFUSES any database whose name does not contain "probe", because it
 * creates and deletes accounts. Run `npx prisma migrate deploy` against that
 * database first. Every account it makes is @probe.invalid and is deleted in
 * `finally`, cascading everything it owned.
 *
 * Run it when src/lib/data/, src/lib/mcp/ or prisma/ changes. It is part of
 * the gate in CLAUDE.md and runs in CI on every pull request.
 */
import { createJiti } from "jiti";
import { fileURLToPath } from "node:url";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import { createHash, createHmac } from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbName = new URL(process.env.DATABASE_URL ?? "postgresql://x/none").pathname.slice(1);
if (!dbName.includes("probe")) {
  console.error(`Refusing to run against "${dbName}": the probe only touches a database whose name contains "probe".`);
  process.exit(2);
}

const jiti = createJiti(import.meta.url, { alias: { "@": path.join(root, "src") }, interopDefault: true });
const load = (file) => jiti.import(path.join(root, "src/lib", file));

const { db } = await load("db.ts");
const jobsData = await load("data/jobs.ts");
const appsData = await load("data/applications.ts");
const publicData = await load("data/public.ts");
const startersData = await load("data/starters.ts");
const pushData = await load("data/push.ts");
const { TOOLS, PROMPTS } = await load("mcp/tools.ts");
const { handleMcpPost } = await load("mcp/handler.ts");
const { handlePublicSubmit } = await load("public-submit.ts");
const ratelimit = await load("data/ratelimit.ts");
const usersData = await load("data/users.ts");
const systemData = await load("data/system.ts");
const mailboxData = await load("data/mailbox.ts");
const privacyData = await load("data/privacy.ts");
const teamData = await load("data/team.ts");
const teamRules = await load("team.ts");
const connectionsData = await load("data/connections.ts");
const settingsData = await load("data/settings.ts");
const scheduledData = await load("data/scheduled.ts");
const transferData = await load("data/transfer.ts");
const sampleData = await load("data/sample.ts");
const offsiteData = await load("data/offsite.ts");
const s3 = await load("s3.ts");
const reportsData = await load("data/reports.ts");
const interviewsData = await load("data/interviews.ts");
const timelineData = await load("data/timeline.ts");
const notifyData = await load("data/notify.ts");
const publicNet = await load("public-net.ts");
const oauthData = await load("data/oauth.ts");
const bodyLib = await load("body.ts");

/**
 * Stand in for the network under src/lib/public-net.ts: DNS answers with
 * address(), and a request records { url, headers, body } and answers 200 with
 * reply(url), after running the module's own lookup, so a private address is
 * refused exactly where it would be for real. Returns the undo.
 */
function fakePublicNet(address, record, reply = () => "ok") {
  const real = { ...publicNet.transport };
  publicNet.transport.lookup = (_host, _opts, cb) => cb(null, [{ address: address(), family: 4 }]);
  publicNet.transport.request = (url, opts, onResponse) => {
    const listeners = {};
    const chunks = [];
    const req = {
      on: (ev, fn) => ((listeners[ev] = fn), req),
      write: (c) => chunks.push(c),
      destroy: (e) => listeners.error?.(e),
      end: () => {
        const go = () => {
          record({ url: String(url), headers: opts.headers, body: chunks.join("") });
          const body = Buffer.from(reply(String(url)));
          const res = { statusCode: 200, on: (ev, fn) => (ev === "data" ? fn(body) : ev === "end" ? setImmediate(fn) : null, res) };
          onResponse(res);
        };
        if (!opts.lookup) return go();
        opts.lookup(new URL(url).hostname, {}, (err) => (err ? listeners.error?.(err) : go()));
      },
    };
    return req;
  };
  return () => Object.assign(publicNet.transport, real);
}
const briefMailData = await load("data/brief-mail.ts");
const repliesData = await load("data/replies.ts");
const activityData = await load("data/activity.ts");
const messagesData = await load("data/messages.ts");
const twoFactorData = await load("data/two-factor.ts");
const signInData = await load("data/sign-in.ts");
const totp = await load("totp.ts");
const authLib = await load("auth.ts");

const BASE = "http://probe.invalid";
const called = new Set();
function tool(name) {
  const found = TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`no tool called ${name}`);
  return (user, args = {}) => {
    called.add(name);
    // The owner's own seat. Teammates go through rpc below, the path a real connection takes.
    const seat = { userId: user.id, personId: user.id, role: "OWNER", jobIds: undefined, panelId: undefined };
    return found.handler(args, { userId: user.id, user, person: user, seat, baseUrl: BASE });
  };
}
/** A JSON-RPC call through the transport, as the connection of `person`. */
const rpc = async (person, body) => {
  const res = await handleMcpPost(new Request(`${BASE}/api/mcp`, { method: "POST", body: JSON.stringify(body) }), person, BASE);
  return res.json();
};
/** tools/call through the transport: what a teammate's assistant gets back. */
const rpcCall = async (person, name, args = {}) => {
  called.add(name);
  const got = await rpc(person, { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: args } });
  return { error: got.result?.isError ? got.result.content?.[0]?.text ?? "error" : null, data: got.result?.structuredContent, text: got.result?.content?.[0]?.text ?? "" };
};
const call = (name, user, args) => tool(name)(user, args);

let passed = 0;
const failures = [];
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}${process.env.PROBE_STACK ? error?.stack : ""}`);
  }
}
function ok(condition, message) {
  if (!condition) throw new Error(message);
}
async function refuses(promise, pattern) {
  try {
    await promise;
  } catch (error) {
    if (pattern && !pattern.test(String(error?.message ?? error))) throw new Error(`refused, but with: ${error?.message}`);
    return;
  }
  throw new Error("did not refuse");
}

/**
 * Just enough of an SMTP server for nodemailer to sign in and hand over a
 * message, on a random local port. It takes the password "right-password"
 * and refuses any other, and keeps what it receives.
 */
function fakeSmtp() {
  const received = [];
  const server = net.createServer((sock) => {
    let buf = "";
    let inData = false;
    let msg = { rcpt: [], data: "" };
    const say = (line) => sock.write(`${line}\r\n`);
    say("220 probe ESMTP");
    sock.on("error", () => {});
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (inData) {
          if (line === ".") {
            inData = false;
            received.push(msg);
            msg = { rcpt: [], data: "" };
            say("250 2.0.0 queued");
          } else msg.data += `${line.startsWith("..") ? line.slice(1) : line}\n`;
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === "EHLO") sock.write("250-probe\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n");
        else if (cmd === "HELO") say("250 probe");
        else if (cmd === "AUTH") {
          const creds = Buffer.from(line.split(" ")[2] ?? "", "base64").toString();
          say(creds.endsWith("\0right-password") ? "235 2.7.0 Accepted" : "535 5.7.8 Username and Password not accepted");
        } else if (cmd === "MAIL") say("250 ok");
        else if (cmd === "RCPT") {
          msg.rcpt.push(line);
          say("250 ok");
        } else if (cmd === "DATA") {
          inData = true;
          say("354 go ahead");
        } else if (cmd === "QUIT") {
          say("221 bye");
          sock.end();
        } else if (cmd === "RSET" || cmd === "NOOP") say("250 ok");
        else say("502 not here");
      }
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, received })));
}
const smtp = await fakeSmtp();
let sendable = null;

const stamp = Date.now().toString(36);
const made = [];
async function person(label) {
  const user = await db.user.create({
    data: { email: `${label}-${stamp}@probe.invalid`, name: `Probe ${label}`, passwordHash: "x", companyName: `Probe ${label} Co` },
  });
  made.push(user.id);
  return user;
}

// A 1x1 PNG, so a file question has real image bytes to store and read back.
const PNG = Uint8Array.from(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"),
);

try {
  const a = await person("a");
  const b = await person("b");

  // --- A workspace built the way an assistant builds one -------------------
  const job = await call("create_job", a, {
    title: "Operations Virtual Assistant",
    workplace: "remote",
    employment_type: "full_time",
    salary_min: 800,
    salary_max: 1100,
    salary_currency: "USD",
    salary_period: "month",
    description: "## What you'll do\n\n- Run the support inbox\n- Keep the order sheet right",
    rubric: "A has run an inbox solo and writes clear, warm replies.",
    status: "OPEN",
  });
  const form = await call("set_application_form", a, {
    job_id: job.id,
    questions: [
      { id: "hours", label: "Can you work US Eastern mornings?", type: "yes_no", required: true, knockout: { accept: ["Yes"] } },
      { id: "inbox", label: "Tell us about an inbox you've run.", type: "long_text", required: true },
      { id: "setup", label: "A photo of your work setup", type: "file", required: false, accept: "image" },
    ],
  });
  const listing = await call("create_listing", a, {
    job_id: job.id,
    board: "onlinejobs_ph",
    title: "Operations Virtual Assistant",
    body: "Run our support inbox and order sheet.",
  });
  await call("update_listing", a, { listing_id: listing.id, status: "LIVE", spend: 69 });
  const slug = listing.applyUrl.split("/").pop();

  // --- The public apply page ------------------------------------------------
  const payload = (name, email, hours) => ({
    name,
    email,
    answers: { hours, inbox: "I ran a Zendesk inbox for two years at about 100 tickets a day." },
    telemetry: { inbox: { origin: "PASTED", keystrokes: 0, pastes: 1, pastedChars: 64 } },
    recorded: true,
    durationMs: 90_000,
    files: { setup: { filename: "desk.png", bytes: PNG } },
  });
  const passing = await publicData.submitApplication(slug, payload("Ana Probe", `ana-${stamp}@probe.invalid`, "Yes"));
  const failing = await publicData.submitApplication(slug, payload("Ben Probe", `ben-${stamp}@probe.invalid`, "No"));

  await check("a missed knockout marks the applicant and declines no one", async () => {
    const row = await db.application.findUnique({ where: { id: failing.applicationId } });
    ok(row.qualified === false, `qualified is ${row.qualified}`);
    ok(row.stage === "NEW", `stage moved to ${row.stage}`);
    const good = await db.application.findUnique({ where: { id: passing.applicationId } });
    ok(good.qualified === true, `the passing applicant is ${good.qualified}`);
  });

  await check("a second application with the same email is refused", async () => {
    await refuses(publicData.submitApplication(slug, payload("Ana Again", `ana-${stamp}@probe.invalid`, "Yes")), /already applied/);
  });

  await check("a paste is recorded as pasted, and the upload reads back as an image", async () => {
    const got = await call("get_application", a, { application_id: passing.applicationId });
    const text = JSON.stringify(got);
    ok(/PASTED/.test(text), "no pasted origin on the application");
    const upload = await db.upload.findFirst({ where: { userId: a.id } });
    ok(upload, "the file question stored nothing");
    const read = await call("read_upload", a, { upload_id: upload.id });
    ok(JSON.stringify(read).includes('"image"'), "read_upload did not return an image");
  });

  await check("a word-for-word answer, a shared phone or inbox, and a second name are flagged, within one workspace and one seat's reach", async () => {
    // Ana and Ben sent the same fourteen-word answer to "inbox".
    const got = await call("get_application", a, { application_id: passing.applicationId });
    const copy = got.signals.copiedAnswers.find((c) => c.questionId === "inbox");
    ok(copy?.sameAs.some((o) => o.applicationId === failing.applicationId), "the copied answer isn't flagged");
    ok(got.signals.notes.some((n) => /word for word/.test(n) && /Likely/.test(n)), "the note doesn't say likely");
    const role = await call("create_job", a, { title: "Signals Probe Role", status: "OPEN" });
    const cara = (await call("add_applicant", a, { job_id: role.id, name: "Cara Probe", email: `cara.probe+jobs-${stamp}@gmail.com`, phone: "+63 917 555 0101" })).applicationId;
    const dan = (await call("add_applicant", a, { job_id: role.id, name: "Dan Probe", email: `dan-${stamp}@probe.invalid`, phone: "0917-555-0101" })).applicationId;
    const twin = (await call("add_applicant", a, { job_id: role.id, name: "Cee Probe", email: `caraprobe+other-${stamp}@gmail.com` })).applicationId;
    // The other workspace has the same phone; it must never show.
    const theirs = await call("create_job", b, { title: "Their Role", status: "OPEN" });
    await call("add_applicant", b, { job_id: theirs.id, name: "Not Yours", email: `x-${stamp}@probe.invalid`, phone: "+63 917 555 0101" });
    const seen = (await call("get_application", a, { application_id: cara })).signals;
    const byId = Object.fromEntries(seen.sharedContact.map((o) => [o.applicationId, o]));
    ok(byId[dan]?.samePhone && !byId[dan]?.sameInbox, "a shared phone written two ways isn't flagged");
    ok(byId[twin]?.sameInbox, "a Gmail address with dots and a +tag isn't the same inbox");
    ok(!JSON.stringify(seen).includes("Not Yours"), "another workspace's applicant was named");
    ok(seen.notes.every((n) => !/cheat|fraud|fake|lying/i.test(n)), "a note calls someone names");
    ok((await appsData.getApplication(a.id, cara, { jobIds: [job.id] })).signals.sharedContact.length === 0, "a seat without the job learned of its applicants");
    // The same email under another name keeps the earlier one.
    const other = await call("create_job", a, { title: "Signals Probe Role Two", status: "OPEN" });
    await call("add_applicant", a, { job_id: other.id, name: "Carla Prober", email: `cara.probe+jobs-${stamp}@gmail.com` });
    ok((await call("get_application", a, { application_id: cara })).signals.otherNames.includes("Cara Probe"), "the earlier name was lost");
    await jobsData.archiveJob(a.id, role.id);
    await jobsData.archiveJob(a.id, other.id);
    // b is checked empty later, by the sample workspace's wipe.
    await db.application.deleteMany({ where: { userId: b.id } });
    await db.candidate.deleteMany({ where: { userId: b.id } });
    await db.job.delete({ where: { id: theirs.id } });
  });

  await check("the talent pool offers strong past applicants for a new job, and merging folds a duplicate into one person", async () => {
    const old = await call("create_job", a, { title: "Pool Probe Old", status: "OPEN" });
    const fresh = await call("create_job", a, { title: "Pool Probe New", status: "OPEN" });
    const strong = (await call("add_applicant", a, { job_id: old.id, name: "Pia Pool", email: `pia-${stamp}@probe.invalid` })).applicationId;
    const weak = (await call("add_applicant", a, { job_id: old.id, name: "Wes Pool", email: `wes-${stamp}@probe.invalid` })).applicationId;
    const interviewed = (await call("add_applicant", a, { job_id: old.id, name: "Ida Pool", email: `ida-${stamp}@probe.invalid` })).applicationId;
    const active = (await call("add_applicant", a, { job_id: old.id, name: "Abe Pool", email: `abe-${stamp}@probe.invalid` })).applicationId;
    await call("set_tier", a, { application_id: strong, tier: "A", reason: "probe" });
    await call("set_tier", a, { application_id: weak, tier: "C", reason: "probe" });
    await call("set_tier", a, { application_id: active, tier: "A", reason: "probe" });
    await call("move_stage", a, { application_id: interviewed, stage: "INTERVIEW" });
    for (const id of [strong, weak, interviewed]) await call("move_stage", a, { application_id: id, stage: "REJECTED" });
    let pool = await call("talent_pool", a, { job_id: fresh.id });
    const names = pool.people.map((p) => p.name);
    ok(names[0] === "Pia Pool" && names.includes("Ida Pool"), `the pool is ${names.join(", ")}`);
    ok(!names.includes("Wes Pool") && !names.includes("Abe Pool"), "a C-tier or still-active applicant is in the pool");
    await call("add_applicant", a, { job_id: fresh.id, name: "Pia Pool", email: `pia-${stamp}@probe.invalid`, source: "talent pool" });
    pool = await call("talent_pool", a, { job_id: fresh.id });
    ok(!pool.people.some((p) => p.name === "Pia Pool"), "someone already in the job is still offered");

    // Ida applied to the new job under another address: one person, two records.
    const idaNew = (await call("add_applicant", a, { job_id: fresh.id, name: "Ida P.", email: `ida.work-${stamp}@probe.invalid` })).applicationId;
    const idaOld2 = (await call("add_applicant", a, { job_id: old.id, name: "Ida P.", email: `ida.work-${stamp}@probe.invalid` }).catch(() => null))?.applicationId;
    await call("add_note", a, { application_id: idaNew, body: "Note on the duplicate" });
    const dry = await call("merge_applicants", a, { keep_application_id: interviewed, duplicate_application_id: idaNew, dry_run: true });
    ok(!dry.saved && dry.moved.includes("Pool Probe New") && dry.joined.includes("Pool Probe Old"), `dry run said ${JSON.stringify(dry)}`);
    ok(await db.application.findUnique({ where: { id: idaNew } }), "the dry run saved");
    await call("merge_applicants", a, { keep_application_id: interviewed, duplicate_application_id: idaNew, dry_run: false });
    const after = await call("get_application", a, { application_id: idaNew });
    ok(after.candidate.name === "Ida Pool" && after.candidate.otherEmails.includes(`ida.work-${stamp}@probe.invalid`), "the duplicate's address wasn't kept");
    ok(after.notes.some((n) => n.body === "Note on the duplicate"), "the moved application lost its note");
    ok(!(await db.application.findUnique({ where: { id: idaOld2 } })), "the duplicate application for the same job is still there");
    const keptOld = await call("get_application", a, { application_id: interviewed });
    ok(keptOld.stage === "REJECTED" && keptOld.notes.some((n) => /Merged in Ida P\./.test(n.body)), "the kept application changed stage or has no merge note");
    ok(!(await db.candidate.findFirst({ where: { userId: a.id, email: `ida.work-${stamp}@probe.invalid` } })), "the duplicate person is still there");
    // A new application from the folded address joins the same person.
    const third = await call("create_job", a, { title: "Pool Probe Third", status: "OPEN" });
    const again = (await call("add_applicant", a, { job_id: third.id, name: "Ida P.", email: `IDA.work-${stamp}@probe.invalid` })).applicationId;
    ok((await db.application.findUnique({ where: { id: again } })).candidateId === keptOld.candidate.id, "the folded address made a new person");
    ok((await call("list_applications", a, { search: `ida.work-${stamp}@probe.invalid` })).applications.length >= 1, "search can't find the folded address");
    await refuses(call("merge_applicants", a, { keep_application_id: interviewed, duplicate_application_id: again, dry_run: false }), /already/);
    await refuses(call("merge_applicants", b, { keep_application_id: interviewed, duplicate_application_id: strong, dry_run: false }), /No application|not found/i);
    for (const j of [old, fresh, third]) await jobsData.archiveJob(a.id, j.id);
  });

  await check("the question bank offers each question asked before once, whole, with where it was used", async () => {
    const q1 = { id: "tz", label: "Which time zone do you work from?", type: "short_text", required: true };
    const q2 = { id: "mornings", label: "Can you work US mornings?", type: "yes_no", required: true, knockout: { accept: ["Yes"] } };
    const j1 = await call("create_job", a, { title: "Bank Probe One" });
    const j2 = await call("create_job", a, { title: "Bank Probe Two" });
    await call("set_application_form", a, { job_id: j1.id, questions: [q1, q2] });
    await call("set_application_form", a, { job_id: j2.id, questions: [{ ...q1, label: "Which time zone do you work from? " }] });
    const all = await call("question_bank", a, { search: "time zone" });
    const tz = all.questions.filter((x) => /time zone do you work/.test(x.question.label));
    ok(tz.length === 1 && tz[0].usedOn === 2 && tz[0].jobs.includes("Bank Probe Two"), `time zone rows: ${JSON.stringify(tz)}`);
    const m = (await call("question_bank", a, { search: "US mornings" })).questions.find((x) => x.question.id === "mornings");
    ok(m?.question.knockout?.accept?.[0] === "Yes", "the knockout rule didn't come back whole");
    ok(!(await call("question_bank", a, { search: "US mornings", exclude_job_id: j1.id })).questions.some((x) => x.question.id === "mornings"), "exclude_job_id kept that job's own question");
    ok(!(await call("question_bank", b, { search: "time zone do you work" })).questions.length, "another workspace sees the questions");
    for (const j of [j1, j2]) await jobsData.archiveJob(a.id, j.id);
  });

  await check("a listing shown in Spanish or Filipino words its apply page that way and keeps answers as they were", async () => {
    const lj = await call("create_job", a, { title: "Idioma Probe", status: "OPEN" });
    await call("set_application_form", a, { job_id: lj.id, questions: [{ id: "ok", label: "¿Puedes trabajar de mañana?", type: "yes_no", required: true, knockout: { accept: ["Yes"] } }] });
    const es = await call("create_listing", a, { job_id: lj.id, board: "careers", title: "Asistente", body: "Trabaja con nosotros.", language: "es" });
    await refuses(call("create_listing", a, { job_id: lj.id, board: "careers", title: "x", body: "x", language: "de" }), /language is one of/);
    const esSlug = es.applyUrl.split("/").pop();
    const page = await publicData.publicListing(esSlug);
    ok(page.language === "es" && /Tu postulación va a/.test(page.privacyNotice), `language ${page.language}, notice ${page.privacyNotice}`);
    ok((await call("get_listing", a, { listing_id: es.id })).language === "es", "get_listing doesn't say the language");
    const sent = await publicData.submitApplication(esSlug, { name: "Sol Idioma", email: `sol-${stamp}@probe.invalid`, answers: { ok: "Yes" }, telemetry: {}, recorded: false, durationMs: 0 });
    ok((await call("get_application", a, { application_id: sent.applicationId })).qualified === true, "a Spanish page's yes didn't pass the knockout");
    ok((await call("update_listing", a, { listing_id: es.id, language: "fil" })).language === "fil", "update_listing didn't change the language");
    ok(/Mapupunta ang aplikasyon mo/.test((await publicData.publicListing(esSlug)).privacyNotice), "the Filipino notice isn't shown");
    await jobsData.archiveJob(a.id, lj.id);
  });

  await check("the voluntary survey is offered only where it's on, saved apart from the application, and reported only as counts", async () => {
    const sj = await call("create_job", a, { title: "Survey Probe Role", status: "OPEN" });
    const sl = await call("create_listing", a, { job_id: sj.id, board: "careers", title: "Survey Probe Role", body: "x" });
    const sSlug = sl.applyUrl.split("/").pop();
    const bare = (name, email) => ({ name, email, answers: {}, telemetry: {}, recorded: false, durationMs: 0 });
    const before = await publicData.submitApplication(sSlug, bare("Pre Survey", `pre-${stamp}@probe.invalid`));
    ok((await publicData.surveyLink(before.applicationId)) === null, "a survey link where the job doesn't offer it");
    await call("update_job", a, { job_id: sj.id, demographics_survey: true });
    const ids = [];
    for (let i = 0; i < 6; i++) ids.push((await publicData.submitApplication(sSlug, bare(`Sur Vey ${i}`, `survey${i}-${stamp}@probe.invalid`))).applicationId);
    const link = await publicData.surveyLink(ids[0]);
    ok(link && link.startsWith("/status/") && link.endsWith("#survey"), `survey link ${link}`);
    const tokenOf = async (id) => (await db.application.findUnique({ where: { id } })).screenToken;
    ok((await publicData.publicSurvey(await tokenOf(ids[0]))).answered === false, "the survey shows as answered before it was");
    for (let i = 0; i < 6; i++) await publicData.answerSurvey(await tokenOf(ids[i]), { gender: i < 5 ? "woman" : "man", ethnicity: "nonsense", veteran: "decline" });
    await publicData.answerSurvey(await tokenOf(ids[0]), { gender: "man" });
    ok((await db.demographicAnswer.findUnique({ where: { applicationId: ids[0] } })).gender === "woman", "a second answer overwrote the first");
    await refuses(publicData.answerSurvey(await tokenOf(before.applicationId) + "x", { gender: "woman" }), /isn't valid/);
    const report = await call("demographics_report", a, { job_id: sj.id });
    const g = report.questions.find((q) => q.question === "Gender").answers;
    ok(g.find((x) => x.answer === "Woman").answered === 5 && g.find((x) => x.answer === "Man").answered === "fewer than 5", `gender counts ${JSON.stringify(g)}`);
    ok(report.questions.find((q) => q.question === "Race or ethnicity").skipped === 6, "an unknown answer wasn't counted as skipped");
    const app = JSON.stringify(await call("get_application", a, { application_id: ids[0] }));
    ok(!/woman|demograph|ethnicity/i.test(app), "get_application shows survey answers");
    ok(!JSON.stringify(await call("list_applications", a, { job_id: sj.id })).match(/woman/i), "list_applications shows survey answers");
    const mine = await call("export_applicant_data", a, { application_id: ids[0] });
    ok(mine.applications[0].voluntarySurvey?.gender === "woman", "the applicant's own data request leaves out their survey answers");
    await jobsData.archiveJob(a.id, sj.id);
  });

  await check("the public form refuses an answer set with a required question missing", async () => {
    await refuses(
      publicData.submitApplication(slug, { name: "No Answers", email: `none-${stamp}@probe.invalid`, answers: {}, telemetry: {}, recorded: false, durationMs: 0 }),
      /another look/,
    );
  });

  const post = (body, address) =>
    handlePublicSubmit(
      new Request(`${BASE}/api/apply/${slug}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.9.9.${Math.floor(Math.random() * 250)}, ${address}` }, body: JSON.stringify(body) }),
      "apply",
      slug,
      (p) => publicData.submitApplication(slug, p),
    );
  await check("a post that fills the hidden trap field is answered ok and saved nowhere", async () => {
    const before = await db.application.count({ where: { userId: a.id } });
    const res = await post({ ...payload("Bot Probe", `bot-${stamp}@probe.invalid`, "Yes"), files: undefined, trap: "http://spam.invalid" }, `198.51.100.${stamp.length}`);
    ok(res.status === 200, `status ${res.status}`);
    ok((await db.application.count({ where: { userId: a.id } })) === before, "the trapped post saved an application");
  });
  await check("one address is held to the hourly limit, and its address is stored only as a hash", async () => {
    const address = `203.0.113.${(Date.now() % 200) + 1}`;
    let last;
    for (let i = 0; i <= ratelimit.LIMITS.perTarget; i++) last = await post({ name: "", email: "", answers: {} }, address);
    ok(last.status === 429, `post ${ratelimit.LIMITS.perTarget + 1} got ${last.status}`);
    const other = await post({ name: "", email: "", answers: {} }, "192.0.2.77");
    ok(other.status !== 429, "a different address was limited too");
    const leaked = await db.$queryRaw`SELECT 1 FROM "RateHit" WHERE "key" LIKE ${"%" + address + "%"}`;
    ok(leaked.length === 0, "the raw address is in RateHit");
  });

  // --- Every tool, once, on that workspace -----------------------------------
  const app = passing.applicationId;
  let screeningId;
  await check("the read tools answer", async () => {
    ok((await call("get_board_guide", a, {})).boards.length >= 5, "fewer than five board guides");
    await call("get_board_guide", a, { board: "linkedin" });
    ok((await call("list_jobs", a, {})).some((j) => j.id === job.id), "list_jobs misses the job");
    await call("get_job", a, { job_id: job.id });
    await call("get_listing", a, { listing_id: listing.id });
    await call("get_form", a, { form_id: form.formId });
    const report = await call("listing_report", a, { job_id: job.id });
    ok(JSON.stringify(report).includes(listing.id), "listing_report misses the listing");
    ok("nextTest" in report, "listing_report has no nextTest");
    ok((await call("list_applications", a, { job_id: job.id })).applications.length === 2, "list_applications is not two rows");
    await call("daily_brief", a, {});
  });

  await check("list_applications finds someone by name or email, and next and previous walk the same list", async () => {
    const byName = (await call("list_applications", a, { search: "ben probe" })).applications;
    ok(byName.length === 1 && byName[0].id === failing.applicationId, `search by name found ${JSON.stringify(byName.map((r) => r.candidate))}`);
    const byMail = (await call("list_applications", a, { search: `ANA-${stamp}` })).applications;
    ok(byMail.length === 1 && byMail[0].id === passing.applicationId, "search by email doesn't find exactly Ana");
    ok((await call("list_applications", a, { search: "nobody-by-this-name" })).applications.length === 0, "a search that matches nothing returns rows");
    const order = (await appsData.listApplications(a.id, { jobId: job.id, sort: "tier" })).applications.map((r) => r.id);
    const near = await appsData.applicationNeighbors(a.id, order[0], { jobId: job.id, sort: "tier" });
    ok(near.prev === null && near.next === order[1] && near.position === 1 && near.count === order.length, `neighbors are ${JSON.stringify(near)}`);
    const narrowed = await appsData.applicationNeighbors(a.id, passing.applicationId, { search: `ana-${stamp}` });
    ok(narrowed.count === 1 && !narrowed.prev && !narrowed.next, "a search doesn't narrow next and previous");
    const foreign = await appsData.applicationNeighbors(b.id, passing.applicationId, {});
    ok(foreign.position === null && !foreign.prev && !foreign.next, "another workspace walks into A's applicants");
  });

  await check("list_applications pages with a cursor, compact rows are short, and another workspace's cursor is refused", async () => {
    const all = (await call("list_applications", a, { sort: "tier" })).applications.map((r) => r.id);
    const walked = [];
    let cursor;
    for (let i = 0; i < 10; i++) {
      const page = await call("list_applications", a, { sort: "tier", limit: 1, ...(cursor ? { cursor } : {}) });
      walked.push(...page.applications.map((r) => r.id));
      ok(page.total === all.length, `page ${i} says ${page.total}, not ${all.length}`);
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    ok(JSON.stringify(walked) === JSON.stringify(all), `one at a time walked ${walked.length} of ${all.length}, or in another order`);
    const compact = await call("list_applications", a, { compact: true, sort: "tier" });
    ok(compact.applications.length === all.length && !("provenance" in compact.applications[0]) && !("email" in compact.applications[0]), "compact rows carry the long fields");
    ok(compact.applications[0].id === all[0] && "effectiveTier" in compact.applications[0], "compact rows aren't in the same order, or lack the tier");
    const foreign = await rpcCall(b, "list_applications", { cursor: all[0] });
    ok(foreign.error, "B paged with one of A's applicants as the cursor");
    const last = all[all.length - 1];
    const near = await appsData.applicationNeighbors(a.id, last, { sort: "tier" });
    ok(near.next === null && near.prev === all[all.length - 2] && near.position === all.length, `the last one's neighbors are ${JSON.stringify(near)}`);
  });

  await check("the job, form and listing writes land", async () => {
    await call("update_job", a, { job_id: job.id, team: "Operations" });
    await call("update_form", a, {
      form_id: form.formId,
      questions: [
        { id: "hours", label: "Can you work US Eastern mornings?", type: "yes_no", required: true, knockout: { accept: ["Yes"] } },
        { id: "inbox", label: "Tell us about an inbox you've run.", type: "long_text", required: true },
        { id: "setup", label: "A photo of your work setup", type: "file", required: false, accept: "image" },
      ],
    });
    const screening = await call("create_screening_form", a, {
      job_id: job.id,
      name: "A short task",
      questions: [{ id: "reply", label: "Reply to this customer.", type: "task", brief: "Sam's order is late.", minutes: 20 }],
    });
    screeningId = screening.formId;
    const link = await call("get_screening_link", a, { application_id: app, form_id: screening.formId, move_to_screen: true });
    ok(link.url.startsWith(BASE), "the screening link is not on this instance");
  });

  await check("the same send twice, one after the other or at once, makes one application and succeeds both times", async () => {
    const p1 = { ...payload("Rid Probe", `rid-${stamp}@probe.invalid`, "Yes"), requestId: `rid-${stamp}-first` };
    const one = await publicData.submitApplication(slug, p1);
    const two = await publicData.submitApplication(slug, p1);
    ok(!one.repeat && two.repeat && two.applicationId === one.applicationId, "a second tap of the same send wasn't found");
    const p2 = { ...payload("Ria Probe", `ria-${stamp}@probe.invalid`, "Yes"), requestId: `ria-${stamp}-both` };
    const both = await Promise.all([publicData.submitApplication(slug, p2), publicData.submitApplication(slug, p2)]);
    ok(both[0].applicationId === both[1].applicationId && both.some((r) => r.repeat), "two tries at once didn't land on one application");
    ok((await db.application.count({ where: { userId: a.id, candidate: { email: `ria-${stamp}@probe.invalid` } } })) === 1, "two tries at once made two applications");
    // Screening: the same send again succeeds; a different send to the same form is still refused.
    const form = await db.form.findUnique({ where: { id: screeningId } });
    const token = (await db.application.findUnique({ where: { id: one.applicationId } })).screenToken;
    const answer = { answers: { reply: "Sorry Sam, it ships today." }, telemetry: { reply: { typedChars: 26, keystrokes: 26, focusMs: 600_000, typingMs: 300_000 } }, recorded: true, durationMs: 1000, requestId: `scr-${stamp}-once` };
    const s1 = await publicData.submitScreening(form.slug, token, answer);
    const s2 = await publicData.submitScreening(form.slug, token, answer);
    ok(!s1.repeat && s2.repeat, "a second tap of the same screening send wasn't found");
    await refuses(publicData.submitScreening(form.slug, token, { ...answer, requestId: `scr-${stamp}-other` }), /already sent/);
    ok((await db.submission.count({ where: { formId: form.id, applicationId: one.applicationId } })) === 1, "the screening form was saved twice");
    // A work sample says how long they were in its box; other written answers don't.
    const read = (await call("get_application", a, { application_id: one.applicationId })).submissions.flatMap((x) => x.answers);
    ok(/^10 minutes in the answer box, 5 minutes of it typing\.$/.test(read.find((x) => x.questionId === "reply")?.timeSpent?.summary ?? ""), "the work sample has no time spent");
    ok(read.find((x) => x.questionId === "inbox")?.timeSpent === null, "a plain answer has a work-sample time");
    await appsData.archiveApplication(a.id, one.applicationId);
    await appsData.archiveApplication(a.id, both[0].applicationId);
  });

  await check("tiers are proposed by Claude and decided by a person", async () => {
    await call("rank_applicants", a, {
      job_id: job.id,
      rankings: [
        { application_id: app, tier: "A", reason: "Ran an inbox at 100 a day." },
        { application_id: failing.applicationId, tier: "C", reason: "Can't work the hours." },
      ],
    });
    const before = await db.application.findUnique({ where: { id: app } });
    ok(before.proposedTier === "A" && before.tier === null, "a proposal decided the tier");
    await call("set_tier", a, { application_id: app, tier: "A", reason: "Agreed." });
    ok((await db.application.findUnique({ where: { id: app } })).tier === "A", "set_tier did not decide");
  });

  await check("Undo after a tier click puts back the tier, its reason and who decided", async () => {
    await appsData.setTier(a.id, app, "C", "", "app");
    await appsData.restoreTier(a.id, app, { tier: "A", reason: "Agreed.", by: "mcp" });
    const back = await db.application.findUnique({ where: { id: app } });
    ok(back.tier === "A" && back.tierReason === "Agreed." && back.tierBy === "mcp", `restored ${back.tier} "${back.tierReason}" by ${back.tierBy}`);
    await refuses(appsData.restoreTier(b.id, app, { tier: "C", reason: "", by: "app" }));
    ok((await db.application.findUnique({ where: { id: app } })).tier === "A", "another workspace restored A's tier");
  });

  await check("applicants, notes, stages and imports", async () => {
    const added = await call("add_applicant", a, { job_id: job.id, name: "Cy Probe", email: `cy-${stamp}@probe.invalid`, source: "referral" });
    await call("add_note", a, { application_id: added.applicationId, body: "Met at a meetup." });
    await call("move_stage", a, { application_id: added.applicationId, stage: "SCREEN" });
    const csv = `Name,Email\nDee Probe,dee-${stamp}@probe.invalid\n`;
    const preview = await call("import_applicants", a, { job_id: job.id, csv });
    ok((await db.candidate.count({ where: { userId: a.id, email: `dee-${stamp}@probe.invalid` } })) === 0, "a dry run saved a candidate");
    ok(preview, "no preview");
    await call("import_applicants", a, { job_id: job.id, csv, dry_run: false });
    ok((await db.candidate.count({ where: { userId: a.id, email: `dee-${stamp}@probe.invalid` } })) === 1, "the import saved nothing");
  });

  await check("a job's own stages", async () => {
    const steps = await call("update_job", a, { job_id: job.id, stages: [{ label: "Phone screen", stage: "SCREEN" }, { label: "Trial task", stage: "SCREEN" }] });
    ok(steps.steps.length === 7 && steps.steps[1].label === "Phone screen" && steps.steps[0].label === "New", `effective steps: ${JSON.stringify(steps.steps.map((s) => s.label))}`);
    const trial = steps.steps.find((s) => s.label === "Trial task");
    const moved = await call("move_stage", a, { application_id: app, step: "trial task" });
    ok(moved.stage === "SCREEN" && moved.step === "Trial task", `moving by step name: ${JSON.stringify(moved)}`);
    const got = await call("get_job", a, { job_id: job.id });
    ok(got.steps.find((s) => s.id === trial.id).applicants >= 1, "get_job doesn't count the applicant on their step");
    ok((await call("get_application", a, { application_id: app })).step === "Trial task", "get_application doesn't say the step");
    ok((await call("list_applications", a, { job_id: job.id })).applications.find((x) => x.id === app).step === "Trial task", "list_applications doesn't say the step");
    await refuses(call("move_stage", a, { application_id: app, step: "Reference call" }), /This job's stages are/);
    await refuses(call("move_stage", a, { application_id: app, step: "Trial task", stage: "INTERVIEW" }), /is in SCREEN/);
    await refuses(call("update_job", a, { job_id: job.id, stages: [{ label: "Call", stage: "SCREEN" }, { label: "call", stage: "INTERVIEW" }] }), /two stages called/);
    await refuses(call("update_job", a, { job_id: job.id, stages: [{ label: "Odd", stage: "MAYBE" }] }), /needs a stage kind/);
    // Renaming keeps the id, so the applicant stays put; a stage alone clears the step.
    await call("update_job", a, { job_id: job.id, stages: [{ label: "Phone screen", stage: "SCREEN" }, { id: trial.id, label: "Paid trial", stage: "SCREEN" }] });
    ok((await call("get_application", a, { application_id: app })).step === "Paid trial", "a rename moved the applicant off their step");
    await call("move_stage", a, { application_id: app, stage: "SCREEN" });
    ok((await db.application.findUnique({ where: { id: app } })).step === null, "a stage move kept the old step");
    await call("update_job", a, { job_id: job.id, stages: [] });
    ok((await call("get_job", a, { job_id: job.id })).steps.length === 6, "an empty list didn't go back to the six");
  });

  await check("interviews, scorecards and offers", async () => {
    // Days from now, not fixed dates: offered times must be in the future, and fixed ones expired on 3 December 2026.
    const days = (n) => new Date(Date.now() + n * 86400_000).toISOString();
    const i = await call("schedule_interview", a, { application_id: app, title: "Call with the founder", format: "video", scheduled_at: days(2), interviewers: "William" });
    const interviewId = i.id ?? i.interviewId ?? i.interview?.id;
    ok(interviewId, `no interview id in ${JSON.stringify(i).slice(0, 200)}`);
    const offered = await call("schedule_interview", a, { application_id: app, title: "Second round", offer_times: [days(3), days(4)] });
    ok(JSON.stringify(offered).includes("/book/"), "offering times returned no booking link");
    // A bad offered time is refused before anything is written: no empty round is left behind.
    const rounds = await db.interview.count({ where: { applicationId: app } });
    await refuses(call("schedule_interview", a, { application_id: app, title: "Third round", offer_times: ["not a time"] }), /isn't a date/);
    await refuses(call("schedule_interview", a, { application_id: app, title: "Third round", offer_times: [""] }), /empty/);
    await refuses(call("schedule_interview", a, { application_id: app, title: "Third round", offer_times: ["2020-01-01T10:00:00Z"] }), /already passed/);
    ok((await db.interview.count({ where: { applicationId: app } })) === rounds, "a refused offer_times left a new round behind");
    // The owner has no Interviews page, so the link goes to the applicant.
    const linked = await rpcCall(a, "schedule_interview", { interview_id: interviewId, interviewers: "William" });
    ok(linked.data?.screen === `${BASE}/applications/${app}`, `the owner's interview link is ${linked.data?.screen}`);
    await call("record_scorecard", a, { interview_id: interviewId, interviewer: "William", recommendation: "YES", summary: "Clear and warm." });
    ok((await call("list_interviews", a, { job_id: job.id })).length >= 2, "list_interviews misses a round");
    const o = await call("record_offer", a, { application_id: app, title: "Operations VA", pay_amount: 1000, pay_currency: "USD", pay_period: "month" });
    await call("record_offer", a, { offer_id: o.id, status: "EXTENDED" });
    await refuses(call("record_offer", a, { application_id: app, pay_currency: "dollars" }), /three-letter/);
    await refuses(call("record_offer", a, { application_id: app, respond_by: days(-3) }), /already passed/);
    // A version whose respond-by date has gone since it was written can't be extended as it is.
    const stale = await call("record_offer", a, { application_id: app, respond_by: days(5) });
    await db.offer.update({ where: { id: stale.id }, data: { respondBy: new Date(Date.now() - 3 * 86400_000) } });
    await refuses(call("record_offer", a, { offer_id: stale.id, status: "EXTENDED" }), /respond-by date has passed/);
  });

  await check("messages are drafted and logged, never sent by the server", async () => {
    const prep = await call("prep_message", a, { application_id: app, kind: "INTERVIEW_INVITE" });
    ok(prep, "prep_message returned nothing");
    const saved = await call("save_message", a, { application_id: app, kind: "OTHER", subject: "Hello", body: "Thanks for applying." });
    const id = saved.id ?? saved.messageId;
    ok(id, `no message id in ${JSON.stringify(saved).slice(0, 200)}`);
    await call("save_message", a, { message_id: id, status: "SENT" });
  });

  await check("probes, references and the share link", async () => {
    await call("save_probes", a, { application_id: app, probes: [{ question: "Which macros did you write?", why: "They claimed to write most of them." }] });
    await call("save_probes", a, { application_id: app, index: 0, asked: true, note: "About 40 macros." });
    const r = await call("request_reference", a, { application_id: app, name: "Pat Referee", relation: "Former manager" });
    ok(JSON.stringify(r).includes("/ref/"), "no reference link");
    const s = await call("share_applicant", a, { application_id: app, shared: true });
    const shareSlug = JSON.stringify(s).match(/\/s\/([A-Za-z0-9_-]+)/)?.[1];
    ok(shareSlug, `no share link in ${JSON.stringify(s).slice(0, 200)}`);
    const shown = await publicData.publicShared(shareSlug);
    ok(shown, "the share link shows nothing");
    ok(!JSON.stringify(shown).includes("desk.png"), "the share link shows a file's name");
    await call("share_applicant", a, { application_id: app, shared: false });
    ok(!(await publicData.publicShared(shareSlug)), "the share link still works after it was turned off");
  });

  await check("the company profile and the sample workspace", async () => {
    const made = await call("update_company", a, { company_name: "Probe Co", about: "We make probes." });
    ok(made.publicTheme === "dark", `applicants' pages start ${made.publicTheme}, not dark`);
    ok((await call("update_company", a, { public_theme: "system" })).publicTheme === "system", "public_theme didn't save");
    await refuses(call("update_company", a, { public_theme: "pink" }), /dark, light, system/);
    await refuses(call("update_company", a, { company_name: "  " }), /can't be blank/);
    ok((await db.user.findUnique({ where: { id: a.id } })).companyName === "Probe Co", "a blank company name was saved");
    // A NUL character, as text copied out of a PDF carries, is dropped rather than failing the save.
    const nul = await rpcCall(a, "create_job", { title: "Nul\u0000 role" });
    ok(!nul.error && (await db.job.findUnique({ where: { id: nul.data.id } })).title === "Nul role", `a NUL in an argument: ${nul.error}`);
    await db.job.delete({ where: { id: nul.data.id } });
    await refuses(call("create_job", a, { title: "Negative", salary_min: -5 }), /0 or more/);
    await refuses(call("create_job", a, { title: "Dollars", salary_currency: "dollars" }), /three-letter/);
    await call("update_company", a, { public_theme: "dark" });
    // The setup wizard's one call: a starter, open, with its careers apply link live and pay in the words.
    const launched = await startersData.launchRole(b.id, { starter: "support", salaryMin: 500, salaryMax: 700, salaryCurrency: "usd", salaryPeriod: "month", hours: "", boards: ["indeed"], companyName: "Probe B" });
    const lj = await db.job.findUnique({ where: { id: launched.job.id }, include: { listings: true } });
    ok(lj.status === "OPEN" && lj.description.includes("Pay: USD 500 to 700 per month.") && !lj.description.includes("To be set") && !lj.description.includes("Hours:"), `the wizard wrote: ${lj.description.slice(-120)}`);
    ok(lj.listings.map((l) => `${l.board}:${l.status}`).sort().join() === "careers:LIVE,indeed:DRAFT", `the wizard made ${lj.listings.map((l) => `${l.board}:${l.status}`)}`);
    ok((await publicData.publicListing(launched.listings.find((l) => l.board === "careers").slug))?.open === true, "the wizard's apply link isn't open");
    const bare = await startersData.launchRole(b.id, { starter: "sales", boards: [] });
    ok(!(await db.job.findUnique({ where: { id: bare.job.id } })).description.includes("## Pay and hours"), "with no pay or hours the section stays on a live page");
    await db.job.deleteMany({ where: { id: { in: [launched.job.id, bare.job.id] } } });
    await call("load_sample_workspace", b, {});
    ok((await db.job.count({ where: { userId: b.id, sample: true } })) === 1, "no sample job");
    await call("wipe_sample_workspace", b, {});
    ok((await db.job.count({ where: { userId: b.id } })) === 0, "the wipe left a job behind");
  });

  await check("only the owner turns the spam check on, the secret never comes back, and it guards the apply page", async () => {
    await refuses(call("set_spam_check", b, { site_key: "1x00000000000000000000AA", secret_key: "1x0000000000000000000000000000000AA" }), /owner/);
    await db.user.update({ where: { id: a.id }, data: { role: "OWNER" } });
    const on = await call("set_spam_check", a, { site_key: "1x00000000000000000000AA", secret_key: "2x0000000000000000000000000000000AA" });
    ok(on.on === true, "it didn't turn on");
    ok(!JSON.stringify(on).includes("2x000"), "the secret came back");
    ok(!JSON.stringify(await call("set_spam_check", b, {})).includes("2x000"), "the status shows the secret");
    const before = await db.application.count({ where: { userId: a.id } });
    const noToken = await post({ ...payload("Tok Probe", `tok-${stamp}@probe.invalid`, "Yes"), files: undefined }, "192.0.2.10");
    ok(noToken.status === 400, `a post without a token got ${noToken.status}`);
    const failing = await post({ ...payload("Tok Probe", `tok-${stamp}@probe.invalid`, "Yes"), files: undefined, turnstile: "XXXX.DUMMY.TOKEN.XXXX" }, "192.0.2.11");
    ok(failing.status === 400, `a token Cloudflare rejects got ${failing.status}`);
    await call("set_spam_check", a, { site_key: "1x00000000000000000000AA", secret_key: "1x0000000000000000000000000000000AA" });
    const passing = await post({ ...payload("Tok Probe", `tok-${stamp}@probe.invalid`, "Yes"), files: undefined, turnstile: "XXXX.DUMMY.TOKEN.XXXX" }, "192.0.2.12");
    ok(passing.status === 200, `a token Cloudflare accepts got ${passing.status}`);
    ok((await db.application.count({ where: { userId: a.id } })) === before + 1, "the accepted post saved nothing");
    const off = await call("set_spam_check", a, { site_key: "", secret_key: "" });
    ok(off.on === false, "it didn't turn off");
    await db.user.update({ where: { id: a.id }, data: { role: "MEMBER" } });
  });

  await check("only the owner reads the instance's health, and caught errors show in it", async () => {
    await refuses(call("instance_health", b, {}), /owner/);
    await db.user.update({ where: { id: a.id }, data: { role: "OWNER" } });
    await systemData.recordError(`probe-${stamp}`, new Error("a probe error"));
    const h = await call("instance_health", a, {});
    ok(h.database.ok && h.database.latestMigration, "no database status");
    ok(h.errors.recent.some((e) => e.where === `probe-${stamp}` && /a probe error/.test(e.message)), "the recorded error isn't listed");
    await db.user.update({ where: { id: a.id }, data: { role: "MEMBER" } });
  });

  await check("a slow query lands in health as SQL without its values, and Server-Timing counts the database", async () => {
    const marker = `probe-slow-${stamp}`;
    await db.$queryRawUnsafe(`SELECT pg_sleep(0.6)::text AS slept, $1::text AS "${marker}"`, "a-secret-value");
    let row;
    for (let i = 0; i < 20 && !row; i++) {
      await new Promise((done) => setTimeout(done, 100));
      row = await db.slowQuery.findFirst({ where: { query: { contains: marker } } });
    }
    ok(row && row.ms >= 500, "the slow query wasn't kept");
    ok(!row.query.includes("a-secret-value"), "the slow query kept its values");
    await db.user.update({ where: { id: a.id }, data: { role: "OWNER" } });
    const h = await call("instance_health", a, {});
    await db.user.update({ where: { id: a.id }, data: { role: "MEMBER" } });
    ok(h.slowQueries.lastSevenDays >= 1 && h.slowQueries.slowest.some((q) => q.query.includes(marker)), "health doesn't list the slow query");
    const { timed, withTiming } = await load("timing.ts");
    const res = await timed(async () => {
      await db.user.count();
      return withTiming(new Response("ok"));
    });
    ok(/^db;dur=\d+;desc="1 query", total;dur=\d+$/.test(res.headers.get("server-timing") ?? ""), `Server-Timing is ${res.headers.get("server-timing")}`);
    await db.slowQuery.deleteMany({ where: { query: { contains: marker } } });
  });

  await check("a mailbox is saved only after it signs in, and its password never comes back", async () => {
    const box = { host: "127.0.0.1", port: smtp.port, security: "none", username: "a@probe.invalid", from_email: `hiring-${stamp}@probe.invalid`, from_name: "Probe Hiring" };
    ok((await call("set_mailbox", a, {})).connected === false, "a mailbox is connected before any was");
    await refuses(call("set_mailbox", a, { ...box, password: "wrong-password" }), /refused the username or password/);
    ok((await db.mailbox.count({ where: { userId: a.id } })) === 0, "a mailbox that failed to sign in was saved");
    const got = await call("set_mailbox", a, { ...box, password: "right-password" });
    ok(got.connected && got.verifiedAt, "it didn't connect");
    ok(!JSON.stringify(got).includes("right-password"), "the password came back");
    ok(!JSON.stringify(await call("set_mailbox", a, {})).includes("right-password"), "the status shows the password");
    await call("set_mailbox", b, { ...box, from_email: `b-${stamp}@probe.invalid`, password: "right-password" });
  });

  await check("someone who applies gets one receipt, from the person's address, saying only that it arrived", async () => {
    const before = smtp.received.length;
    const r = await publicData.submitApplication(slug, payload("Rae Probe", `rae-${stamp}@probe.invalid`, "Yes"));
    await mailboxData.sendReceipt(r.userId, r.applicationId);
    await mailboxData.sendReceipt(r.userId, r.applicationId);
    ok(smtp.received.length === before + 1, `${smtp.received.length - before} receipts went out`);
    const mail = smtp.received.at(-1);
    ok(mail.rcpt.some((l) => l.includes(`rae-${stamp}@probe.invalid`)), "the receipt went to someone else");
    ok(mail.data.includes(`hiring-${stamp}@probe.invalid`), "the receipt isn't from the person's address");
    const row = await db.message.findFirst({ where: { applicationId: r.applicationId, kind: "RECEIPT" } });
    ok(row?.status === "SENT" && row.sentVia === "mailbox", `the receipt is ${row?.status} via ${row?.sentVia}`);
    ok(/Hi Rae,/.test(row.body) && /Operations Virtual Assistant/.test(row.body), "the receipt's placeholders weren't filled");
    const app = await db.application.findUnique({ where: { id: r.applicationId } });
    ok(row.body.includes(`${BASE}/status/${app.screenToken}`), "the receipt has no status link");
  });

  await check("an applicant's status page shows only what they've been told, and nothing private", async () => {
    const r = await publicData.submitApplication(slug, payload("Ida Probe", `ida-${stamp}@probe.invalid`, "Yes"));
    const token = (await db.application.findUnique({ where: { id: r.applicationId } })).screenToken;
    const view = await publicData.publicApplicantStatus(token);
    ok(view.status === "received" && view.firstName === "Ida", `a new application shows ${view.status}`);
    await call("set_tier", a, { application_id: r.applicationId, tier: "C" });
    await call("add_note", a, { application_id: r.applicationId, body: "private-note-probe" });
    await call("move_stage", a, { application_id: r.applicationId, stage: "REJECTED" });
    const before = await publicData.publicApplicantStatus(token);
    ok(before.status === "in_review", `rejected but not told shows ${before.status}`);
    const text = JSON.stringify(before);
    ok(!/private-note-probe|"tier"|"C"|@probe\.invalid|PASTED|stage/.test(text), `the status page leaks: ${text.slice(0, 200)}`);
    await call("save_message", a, { application_id: r.applicationId, kind: "REJECTION", body: "Thank you, we're not moving forward.", status: "SENT" });
    ok((await publicData.publicApplicantStatus(token)).status === "closed", "a sent rejection doesn't close the page");
    ok((await publicData.publicApplicantStatus("scr_nobody")) === null, "an unknown token opens a page");
    await appsData.archiveApplication(a.id, r.applicationId);
    ok((await publicData.publicApplicantStatus(token)) === null, "an archived application's page still opens");
  });

  await check("a receipt the mail server refused is tried again by the loop, three times at most, and a person's draft never", async () => {
    const box = await db.mailbox.findUnique({ where: { userId: a.id } });
    await db.mailbox.update({ where: { userId: a.id }, data: { port: 1 } });
    const r = await publicData.submitApplication(slug, payload("Rex Retry", `rex-${stamp}@probe.invalid`, "Yes"));
    await mailboxData.sendReceipt(r.userId, r.applicationId);
    const held = await db.message.findFirst({ where: { applicationId: r.applicationId, kind: "RECEIPT" } });
    ok(held.status === "DRAFT" && held.sendError && held.attempts === 1, `a refused receipt is ${held.status}, try ${held.attempts}`);
    const draft = await call("save_message", a, { application_id: r.applicationId, kind: "OTHER", body: "A person's own draft." });
    await db.message.update({ where: { id: draft.id ?? draft.message?.id }, data: { sendError: "refused once" } });
    await db.mailbox.update({ where: { userId: a.id }, data: { port: box.port } });
    const before = smtp.received.length;
    const done = await mailboxData.retryReceipts();
    ok(done.sent >= 1 && (await db.message.findUnique({ where: { id: held.id } })).status === "SENT", "the retry didn't send the receipt");
    ok(smtp.received.length === before + done.sent, "the retry sent something else");
    ok((await db.message.findUnique({ where: { id: draft.id ?? draft.message?.id } })).status === "DRAFT", "the retry sent a person's draft");
    await db.message.update({ where: { id: held.id }, data: { status: "DRAFT", sendError: "x", attempts: mailboxData.RECEIPT_TRIES } });
    const again = smtp.received.length;
    await mailboxData.retryReceipts();
    ok(smtp.received.length === again, "a receipt was tried a fourth time");
    await db.message.update({ where: { id: held.id }, data: { status: "SENT" } });
  });

  await check("an applicant's history is one dated list, and a hiring manager's leaves out messages and offers", async () => {
    const got = await call("get_application", a, { application_id: passing.applicationId, timeline: true });
    const kinds = new Set(got.timeline.map((e) => e.kind));
    ok(kinds.has("applied") && kinds.has("message") && kinds.has("stage"), `the timeline has ${[...kinds]}`);
    ok(got.timeline.every((e, i, all) => i === 0 || new Date(all[i - 1].at) <= new Date(e.at)), "the timeline isn't oldest first");
    ok(!("timeline" in (await call("get_application", a, { application_id: passing.applicationId }))), "the timeline came without being asked for");
    const narrow = await timelineData.applicantTimeline(a.id, passing.applicationId, { full: false });
    ok(!narrow.some((e) => e.kind === "message" || e.kind === "offer" || e.kind === "reference"), "a narrow seat's timeline shows messages");
    await refuses(timelineData.applicantTimeline(b.id, passing.applicationId), /not found|No application|doesn't exist/i);
  });

  await check("an interview invite carries a calendar file, a booked time gets a confirmation, and reminders go only when turned on", async () => {
    const hours = (n) => new Date(Date.now() + n * 3600_000).toISOString();
    const r = await publicData.submitApplication(slug, { ...payload("Ivy Invite", `ivy-${stamp}@probe.invalid`, "Yes"), timeZone: "Asia/Manila" });
    ok((await db.candidate.findFirst({ where: { email: `ivy-${stamp}@probe.invalid` } })).timeZone === "Asia/Manila", "the apply page's time zone wasn't kept");
    const iv = await call("schedule_interview", a, { application_id: r.applicationId, title: "Screening call", scheduled_at: hours(72), duration_min: 30, location: "https://meet.example/probe" });
    const ivId = iv.id ?? iv.interview?.id;
    const draft = await call("save_message", a, { application_id: r.applicationId, kind: "INTERVIEW_INVITE", subject: "Let's talk", body: "Hi Ivy, see you then." });
    ok(draft.interviewId === ivId, `the invite wasn't tied to the one upcoming interview: ${draft.interviewId}`);
    const before = smtp.received.length;
    await call("send_message", a, { message_id: draft.id });
    const mail = smtp.received.at(-1).data;
    ok(smtp.received.length === before + 1 && /text\/calendar/i.test(mail) && /method=REQUEST/i.test(mail), "the invite went without a calendar file");
    const other = await publicData.submitApplication(slug, payload("Oz Other", `oz-${stamp}@probe.invalid`, "Yes"));
    await refuses(call("save_message", a, { application_id: other.applicationId, kind: "INTERVIEW_INVITE", body: "x", interview_id: ivId }), /isn't this applicant's/);
    // The team's calendar file, and only for this workspace.
    ok(/BEGIN:VCALENDAR[\s\S]*DTSTART:/.test(await interviewsData.interviewCalendar(a.id, ivId)), "the team's calendar file is missing");
    ok((await interviewsData.interviewCalendar(b.id, ivId)) === null, "another workspace gets A's calendar file");

    // Booking: the applicant picks, gets a confirmation with the invite, and can download the file.
    const second = await call("schedule_interview", a, { application_id: r.applicationId, title: "Final with the founder", offer_times: [hours(30), hours(40)] });
    const booking = await db.interview.findFirst({ where: { applicationId: r.applicationId, round: 2 } });
    ok((await publicData.bookingIcs(booking.bookToken)) === null, "a calendar file before a time was picked");
    const booked = await publicData.bookSlot(booking.bookToken, booking.slots[0].toISOString(), "Europe/Madrid");
    ok(booked.interviewId === booking.id && booked.userId === a.id, "bookSlot didn't say which interview");
    ok((await db.candidate.findFirst({ where: { email: `ivy-${stamp}@probe.invalid` } })).timeZone === "Europe/Madrid", "the booking's time zone wasn't kept");
    const sentBefore = smtp.received.length;
    await mailboxData.sendBookingConfirmation(a.id, booking.id);
    await mailboxData.sendBookingConfirmation(a.id, booking.id);
    ok(smtp.received.length === sentBefore + 1, `the confirmation went ${smtp.received.length - sentBefore} times`);
    ok(/text\/calendar/i.test(smtp.received.at(-1).data) && /Europe\/Madrid/.test(smtp.received.at(-1).data), "the confirmation has no invite, or isn't in their time zone");
    ok(/DTSTART:/.test(await publicData.bookingIcs(booking.bookToken)), "the applicant can't download the booked time");
    ok(second && true);

    // Reminders: off by default, then once per time, then again for a new time.
    await db.interview.update({ where: { id: ivId }, data: { scheduledAt: new Date(hours(10)) } });
    const count = () => db.message.count({ where: { interviewId: ivId, kind: "REMINDER" } });
    await mailboxData.sendReminders();
    ok((await count()) === 0, "a reminder went while reminders were off");
    const on = await call("set_mailbox", a, { reminders: true });
    ok(on.remindersOn === true, "set_mailbox didn't turn reminders on");
    await mailboxData.sendReminders();
    await mailboxData.sendReminders();
    ok((await count()) === 1, `reminders sent ${await count()} for one time`);
    const reminder = await db.message.findFirst({ where: { interviewId: ivId, kind: "REMINDER" } });
    ok(reminder.status === "SENT" && /Tomorrow/.test(reminder.subject) && /Manila|Madrid/.test(reminder.body), `the reminder: ${reminder.status} ${reminder.body}`);
    await db.interview.update({ where: { id: ivId }, data: { scheduledAt: new Date(hours(12)) } });
    await mailboxData.sendReminders();
    ok((await count()) === 2, "a new time wasn't reminded");
    await db.interview.update({ where: { id: ivId }, data: { scheduledAt: new Date(hours(1)) } });
    await mailboxData.sendReminders();
    ok((await count()) === 2, "an interview an hour away was reminded");
    await call("set_mailbox", a, { reminders: false });
  });

  await check("the background loop runs each job once per period, however often it ticks", async () => {
    await db.setting.deleteMany({ where: { key: { startsWith: "loop." } } });
    const now = new Date();
    const first = await scheduledData.runDue(now);
    ok("retention" in first && "receipts" in first && "reminders" in first && "prune" in first, `the first tick ran ${Object.keys(first)}`);
    ok(Object.keys(await scheduledData.runDue(new Date(now.getTime() + 60_000))).length === 0, "a tick a minute later ran something again");
    const later = await scheduledData.runDue(new Date(now.getTime() + 16 * 60_000));
    ok(Object.keys(later).join() === "receipts,alerts,reminders,briefs,replies,later", `sixteen minutes later it ran ${Object.keys(later)}`);
    await db.setting.deleteMany({ where: { key: { startsWith: "loop." } } });
    ok(systemData.newerThan("0.10.0", "0.9.9") && !systemData.newerThan("0.2.0", "0.2.0") && !systemData.newerThan("junk", "0.1.0"), "release versions compare wrong");
  });

  await check("a spike of server errors emails the owner once a day, from their own mailbox to their own address", async () => {
    await db.user.update({ where: { id: a.id }, data: { role: "OWNER" } });
    await db.setting.deleteMany({ where: { key: "alert.errors.lastSent" } });
    try {
      const now = new Date();
      await db.errorEvent.createMany({ data: Array.from({ length: systemData.ALERT_AT }, (_, i) => ({ where: `probe-${stamp}`, message: `spike ${i}`, createdAt: now })) });
      const before = smtp.received.length;
      const first = await systemData.errorAlert(new Date(now.getTime() + 1000));
      ok(first.sent, `no alert went out: ${JSON.stringify(first)}`);
      ok(smtp.received.length === before + 1, "the alert didn't reach the mail server");
      const mail = smtp.received.at(-1);
      ok(mail.rcpt.some((r) => r.includes(a.email)) && /server errors in the last hour/.test(mail.data), "the alert went somewhere other than the owner, or says something else");
      const again = await systemData.errorAlert(new Date(now.getTime() + 2000));
      ok(!again.sent && smtp.received.length === before + 1, "a second alert went out the same day");
      const h = await call("instance_health", a, {});
      ok(h.errors.lastAlertSent, "health doesn't say when the last alert went out");
    } finally {
      await db.errorEvent.deleteMany({ where: { where: `probe-${stamp}`, message: { startsWith: "spike " } } });
      await db.setting.deleteMany({ where: { key: "alert.errors.lastSent" } });
      await db.user.update({ where: { id: a.id }, data: { role: "MEMBER" } });
    }
  });

  await check("with receipts off, someone who applies gets nothing", async () => {
    await call("set_mailbox", a, { receipt_on: false });
    const before = smtp.received.length;
    const r = await publicData.submitApplication(slug, payload("Sol Probe", `sol-${stamp}@probe.invalid`, "Yes"));
    ok((await mailboxData.sendReceipt(r.userId, r.applicationId)) === null, "a receipt was made");
    ok(smtp.received.length === before, "a receipt went out with receipts off");
    await call("set_mailbox", a, { receipt_on: true });
  });

  await check("a draft goes out once, through send_message, to the applicant on file", async () => {
    const draft = await call("save_message", a, { application_id: passing.applicationId, kind: "OTHER", subject: "Next step", body: "Hi Ana, a quick question." });
    const before = smtp.received.length;
    const sent = await call("send_message", a, { message_id: draft.id });
    ok(sent.status === "SENT" && sent.sentVia === "mailbox", `send_message left it ${sent.status}`);
    ok(smtp.received.length === before + 1, "nothing reached the mail server");
    ok(smtp.received.at(-1).rcpt.some((l) => l.includes(`ana-${stamp}@probe.invalid`)), "it went to someone else");
    await refuses(call("send_message", a, { message_id: draft.id }), /already sent/);
  });

  let templateId;
  await check("message templates: saved once, listed by prep_message, drafted by draft_messages, sending nothing", async () => {
    await refuses(call("save_message_template", a, { name: "Bad", kind: "REJECTION", body: "Your call is at {time}." }), /\{time\} can't be filled in/);
    await refuses(call("save_message_template", a, { name: "Offer", kind: "OFFER", body: "x" }), /kind is one of/);
    const made = await call("save_message_template", a, { name: "Probe rejection", kind: "REJECTION", subject: "About {job}", body: "Hi {first_name},\n\nThanks for applying for {job}.\n\n{sender}" });
    templateId = made.saved.id;
    await refuses(call("save_message_template", a, { name: "Probe rejection", kind: "OTHER", body: "x" }), /already a template called/);
    const changed = await call("save_message_template", a, { template_id: templateId, subject: "Your application for {job}" });
    ok(changed.saved.subject === "Your application for {job}" && changed.saved.body.startsWith("Hi {first_name}"), "changing the subject lost the body");
    const prep = await call("prep_message", a, { application_id: passing.applicationId, kind: "REJECTION" });
    ok(prep.templates.some((t) => t.id === templateId), "prep_message doesn't list the template");
    ok(!(await call("prep_message", a, { application_id: passing.applicationId, kind: "OTHER" })).templates.some((t) => t.id === templateId), "prep_message lists a rejection template for another kind");
    const before = smtp.received.length;
    const preview = await call("draft_messages", a, { application_ids: [passing.applicationId], template_id: templateId });
    ok(preview.dryRun && /^Hi Ana,/.test(preview.preview.body) && !preview.preview.subject.includes("{"), `the template wasn't filled in: ${JSON.stringify(preview.preview)}`);
    await refuses(call("draft_messages", a, { application_ids: [passing.applicationId], template_id: templateId, body: "x" }), /not both/);
    const saved = await call("draft_messages", a, { application_ids: [passing.applicationId], template_id: templateId, dry_run: false });
    const draft = await db.message.findUnique({ where: { id: saved.applicants[0].messageId } });
    ok(draft.status === "DRAFT" && draft.kind === "REJECTION" && smtp.received.length === before, "drafting from a template sent or mis-kinded it");
    await db.message.delete({ where: { id: draft.id } });
    const starters = await call("save_message_template", a, { starters: true });
    ok(starters.added === 4 && (await call("save_message_template", a, { starters: true })).added === 0, "the starters doubled up");
    const gone = await call("save_message_template", a, { template_id: starters.templates.find((t) => t.name === "Rejection").id, delete: true });
    ok(!gone.templates.some((t) => t.name === "Rejection") && gone.templates.some((t) => t.id === templateId), "delete removed the wrong template");
  });

  await check("one message to several applicants: previewed, drafted once each, sent as a batch", async () => {
    const two = [passing.applicationId, failing.applicationId];
    const body = "Hi {first_name},\n\nThanks for applying for {job}. See where you stand: {status_link}\n\n{sender}";
    const before = await db.message.count({ where: { userId: a.id } });
    const preview = await call("draft_messages", a, { application_ids: two, kind: "OTHER", subject: "{job}: an update", body });
    ok(preview.dryRun === true && preview.wouldDraft === 2 && /^Hi Ana,/.test(preview.preview.body) && preview.preview.body.includes("/status/"), `the preview: ${JSON.stringify(preview).slice(0, 300)}`);
    ok((await db.message.count({ where: { userId: a.id } })) === before, "a dry run saved drafts");
    const screening = await call("draft_messages", a, { application_ids: two, kind: "SCREENING_INVITE", body: "Hi {first_name}, a few questions: {screening_link}" });
    ok(/\/f\/.+\?t=/.test(screening.preview.body), `{screening_link} wasn't the applicant's own link: ${screening.preview.body}`);
    await refuses(call("draft_messages", a, { application_ids: two, kind: "OTHER", body: "Your call is at {time}.", dry_run: false }), /\{time\} can't be filled in/);
    await refuses(call("draft_messages", a, { application_ids: two, kind: "OFFER", body: "x", dry_run: false }), /one at a time/);
    const saved = await call("draft_messages", a, { application_ids: two, kind: "OTHER", subject: "{job}: an update", body, dry_run: false });
    ok(saved.drafted === 2 && saved.applicants.every((x) => x.messageId), "draft_messages didn't save two");
    const again = await call("draft_messages", a, { application_ids: two, kind: "OTHER", body, dry_run: false });
    ok(again.drafted === 0 && again.skipped.length === 2, "running it twice doubled the drafts");
    const sentBefore = smtp.received.length;
    const sent = await call("send_message", a, { message_ids: saved.applicants.map((x) => x.messageId) });
    ok(sent.sent === 2 && smtp.received.length === sentBefore + 2, `the batch sent ${sent.sent}`);
    const resent = await call("send_message", a, { message_ids: saved.applicants.map((x) => x.messageId) });
    ok(resent.sent === 0 && resent.failed === 2, "a sent message went again");
    // A bulk move is all or none.
    const stages = await db.application.findMany({ where: { id: { in: two } }, select: { id: true, stage: true, step: true } });
    await refuses(call("move_stage", a, { application_ids: two, step: "Nowhere" }), /Nothing was moved/);
    ok((await db.application.findMany({ where: { id: { in: two } } })).every((x, i) => x.stage === stages.find((s) => s.id === x.id).stage), "a refused bulk move moved someone");
    const moved = await call("move_stage", a, { application_ids: two, stage: "INTERVIEW" });
    ok(moved.moved === 2 && moved.applications.every((x) => x.stage === "INTERVIEW"), "the bulk move didn't move both");
    // The app's Undo puts them back where moveMany says they were.
    await appsData.restoreStages(a.id, moved.applications.map((x) => ({ id: x.id, ...x.was })));
    const back = await db.application.findMany({ where: { id: { in: two } }, select: { id: true, stage: true, step: true } });
    ok(back.every((x) => { const was = stages.find((s) => s.id === x.id); return x.stage === was.stage && x.step === was.step; }), "Undo of a bulk move didn't put them back");
    await refuses(appsData.restoreStages(b.id, moved.applications.map((x) => ({ id: x.id, ...x.was }))), /No application/);
    // A bulk tier is all or none, and its Undo puts back each one's own tier.
    const tiers = await db.application.findMany({ where: { id: { in: two } }, select: { id: true, tier: true, tierReason: true, tierBy: true } });
    await refuses(call("set_tier", a, { application_ids: [...two, "nope"], tier: "B" }), /No application/);
    const set = await call("set_tier", a, { application_ids: two, tier: "B", reason: "Solid." });
    ok(set.set === 2 && (await db.application.count({ where: { id: { in: two }, tier: "B" } })) === 2, "the bulk tier didn't set both");
    const many = await appsData.setTierMany(a.id, two, null, "", "app");
    await appsData.restoreTiers(a.id, many);
    ok((await db.application.count({ where: { id: { in: two }, tier: "B" } })) === 2, "restoreTiers didn't put the tiers back");
    for (const t of tiers) await db.application.update({ where: { id: t.id }, data: { tier: t.tier, tierReason: t.tierReason, tierBy: t.tierBy } });
    // Archiving takes them out of every list and restore brings them back; nothing is deleted.
    const listed = async () => (await call("list_applications", a, { job_id: job.id })).total;
    const listedBefore = await listed();
    const archived = await call("archive_applications", a, { application_ids: two });
    ok(archived.archived === 2 && (await listed()) === listedBefore - 2, "archiving didn't take both out of the list");
    await refuses(call("archive_applications", a, { application_ids: two }), /already archived/);
    await refuses(call("archive_applications", b, { application_ids: two, restore: true }), /aren't archived applications in this workspace/);
    const restored = await call("archive_applications", a, { application_ids: two, restore: true });
    ok(restored.restored === 2 && (await listed()) === listedBefore, "restore didn't bring both back");
  });

  await check("a mail server that refuses leaves the draft a draft, with the reason", async () => {
    const draft = await call("save_message", a, { application_id: passing.applicationId, kind: "OTHER", body: "Hi Ana." });
    await db.mailbox.update({ where: { userId: a.id }, data: { password: "wrong-password" } });
    await refuses(call("send_message", a, { message_id: draft.id }), /Not sent/);
    const row = await db.message.findUnique({ where: { id: draft.id } });
    ok(row.status === "DRAFT" && row.sendError, `the failed draft is ${row.status} with "${row.sendError}"`);
    await db.mailbox.update({ where: { userId: a.id }, data: { password: "right-password" } });
  });

  await check("nothing goes past the daily limit, and nothing goes without a mailbox", async () => {
    const draft = await call("save_message", a, { application_id: passing.applicationId, kind: "OTHER", body: "Hi Ana, again." });
    const sentAt = new Date();
    await db.message.createMany({
      data: Array.from({ length: mailboxData.DAILY_LIMIT }, () => ({ userId: a.id, applicationId: passing.applicationId, kind: "OTHER", status: "SENT", body: "filler", sentVia: "mailbox", sentAt })),
    });
    await refuses(call("send_message", a, { message_id: draft.id }), /in the last 24 hours/);
    await db.message.deleteMany({ where: { userId: a.id, body: "filler" } });
    await call("set_mailbox", a, { disconnect: true });
    await refuses(call("send_message", a, { message_id: draft.id }), /No mailbox/);
    ok((await db.message.findUnique({ where: { id: draft.id } })).status === "DRAFT", "a refused send changed the draft");
    // Connected again, so the crossing below is refused by the workspace
    // boundary and not by a missing mailbox: A could send this draft.
    await call("set_mailbox", a, { host: "127.0.0.1", port: smtp.port, security: "none", username: "a@probe.invalid", password: "right-password", from_email: `hiring-${stamp}@probe.invalid` });
    sendable = draft.id;
  });

  await check("the apply form states the workspace's own retention and contact, and bad settings are refused", async () => {
    const set = await call("update_company", a, { retention_months: 6, privacy_email: `privacy-${stamp}@probe.invalid` });
    ok(set.retentionMonths === 6 && set.privacyEmail === `privacy-${stamp}@probe.invalid`, `saved ${JSON.stringify(set)}`);
    const notice = (await publicData.publicListing(slug)).privacyNotice;
    ok(/6 months/.test(notice) && notice.includes(`privacy-${stamp}@probe.invalid`), `the form says: ${notice}`);
    await refuses(call("update_company", a, { retention_months: -1 }), /0 \(keep until deleted\)/);
    await refuses(call("update_company", a, { privacy_email: "not an address" }), /email address/);
    await call("update_company", a, { retention_months: 12, privacy_email: "" });
  });

  await check("an applicant's export holds everything about them, archived applications too, and no one else", async () => {
    const extra = await call("create_job", a, { title: "Export Probe Role", status: "OPEN" });
    const second = await call("add_applicant", a, { job_id: extra.id, name: "Ana Probe", email: `ana-${stamp}@probe.invalid` });
    await appsData.archiveApplication(a.id, second.id ?? second.applicationId);
    await call("add_note", a, { application_id: passing.applicationId, body: "export-note-probe" });
    const got = await call("export_applicant_data", a, { email: `ANA-${stamp}@probe.invalid` });
    ok(got.person.email === `ana-${stamp}@probe.invalid`, "the export is someone else's");
    ok(got.applications.length >= 2 && got.applications.some((x) => x.archived), `${got.applications.length} applications, archived one missing`);
    const text = JSON.stringify(got);
    ok(text.includes("Zendesk") && text.includes("export-note-probe") && text.includes("desk.png"), "answers, notes or files are missing");
    ok(!text.includes(`ben-${stamp}`), "another applicant is in the export");
    await refuses(call("export_applicant_data", b, { email: `ana-${stamp}@probe.invalid` }), /Nobody with that email/);
    await jobsData.archiveJob(a.id, extra.id);
  });

  await check("deleting an applicant's data is a dry run until asked, then takes everything", async () => {
    const r = await publicData.submitApplication(slug, payload("Del Probe", `del-${stamp}@probe.invalid`, "Yes"));
    const dry = await call("delete_applicant_data", a, { application_id: r.applicationId });
    ok(dry.dryRun === true && dry.wouldDelete.name === "Del Probe", "the default isn't a dry run");
    ok(await db.application.findUnique({ where: { id: r.applicationId } }), "a dry run deleted the application");
    const uploadsBefore = await db.upload.count({ where: { userId: a.id } });
    await call("delete_applicant_data", a, { email: `del-${stamp}@probe.invalid`, dry_run: false });
    ok(!(await db.application.findUnique({ where: { id: r.applicationId } })), "the application survived");
    ok(!(await db.candidate.findFirst({ where: { userId: a.id, email: `del-${stamp}@probe.invalid` } })), "the person survived");
    ok((await db.upload.count({ where: { userId: a.id } })) === uploadsBefore - 1, "their file survived");
  });

  await check("retention deletes applications from long-closed jobs, keeps hires, and warns first", async () => {
    const old = await call("create_job", a, { title: "Retention Probe Role", status: "OPEN" });
    const gone = await call("add_applicant", a, { job_id: old.id, name: "Old Probe", email: `old-${stamp}@probe.invalid` });
    const hired = await call("add_applicant", a, { job_id: old.id, name: "Hire Probe", email: `hire-${stamp}@probe.invalid` });
    const goneId = gone.id ?? gone.applicationId;
    const hiredId = hired.id ?? hired.applicationId;
    await call("move_stage", a, { application_id: hiredId, stage: "HIRED" });
    await call("update_job", a, { job_id: old.id, status: "CLOSED" });
    ok((await db.job.findUnique({ where: { id: old.id } })).closedAt, "closing the job didn't start the clock");
    await db.job.update({ where: { id: old.id }, data: { closedAt: new Date(Date.now() - 350 * 86400_000) } });
    const brief = await call("daily_brief", a, {});
    ok(brief.deletedWithin30Days?.count >= 1, "the brief doesn't warn before deleting");
    await privacyData.retentionSweep();
    ok(await db.application.findUnique({ where: { id: goneId } }), "the sweep deleted early");
    await db.job.update({ where: { id: old.id }, data: { closedAt: new Date(Date.now() - 400 * 86400_000) } });
    await privacyData.retentionSweep();
    ok(!(await db.application.findUnique({ where: { id: goneId } })), "an application past retention survived");
    ok(!(await db.candidate.findFirst({ where: { userId: a.id, email: `old-${stamp}@probe.invalid` } })), "their person survived");
    ok(await db.application.findUnique({ where: { id: hiredId } }), "the sweep deleted a hire");
    await call("update_job", a, { job_id: old.id, status: "OPEN" });
    ok((await db.job.findUnique({ where: { id: old.id } })).closedAt === null, "reopening didn't stop the clock");
    await jobsData.archiveJob(a.id, old.id);
  });

  await check("an interviewer's link writes one scorecard, shows no one else's, and dies with the application", async () => {
    const iv = await db.interview.findFirst({ where: { userId: a.id, application: { archivedAt: null } } });
    await call("record_scorecard", a, { interview_id: iv.id, interviewer: "Probe Lead", recommendation: "STRONG_NO", summary: "secret-verdict-probe" });
    const got = await call("get_scorecard_link", a, { interview_id: iv.id, interviewer: "Ana Panel" });
    const again = await call("get_scorecard_link", a, { interview_id: iv.id, interviewer: "Ana Panel" });
    ok(got.link === again.link, "asking twice minted a second link");
    const token = got.link.split("/score/")[1];
    const page = await publicData.publicScorecard(token);
    ok(page && page.interviewer === "Ana Panel" && !page.done, "the page didn't open");
    ok(!/secret-verdict-probe|STRONG_NO|PASTED|@probe\.invalid/.test(JSON.stringify(page)), "the page shows another verdict or private data");
    await refuses(publicData.submitScorecard(token, { recommendation: "YES", summary: "" }), /another look/);
    await publicData.submitScorecard(token, { recommendation: "YES", summary: "Clear on reconciliations.", ratings: [{ criterion: "Excel", score: 4 }] });
    const card = await db.scorecard.findFirst({ where: { interviewId: iv.id, interviewer: "Ana Panel" } });
    ok(card?.writtenBy === "link" && card.recommendation === "YES", "the scorecard wasn't saved from the link");
    await refuses(publicData.submitScorecard(token, { recommendation: "NO", summary: "Changed my mind." }), /already in/);
    ok((await db.scorecard.count({ where: { interviewId: iv.id, interviewer: "Ana Panel" } })) === 1, "a second post wrote a second card");
    ok((await publicData.publicScorecard(token)).done === true, "the page doesn't say it's done");
    ok((await publicData.publicScorecard("sc_nobody")) === null, "an unknown token opens a page");
  });

  await check("the careers page lists only open jobs with a live careers listing, and only that apply page is indexable", async () => {
    const set = await call("update_company", a, { careers_slug: `probe-${stamp}` });
    ok(set.careersUrl === `${BASE}/careers/probe-${stamp}`, `careersUrl is ${set.careersUrl}`);
    await refuses(call("update_company", b, { careers_slug: `probe-${stamp}` }), /Another workspace/);
    await refuses(call("update_company", b, { careers_slug: "Not A Slug" }), /lowercase/);
    const open = await call("create_job", a, { title: "Careers Probe Role", status: "OPEN", workplace: "remote", location: "Philippines" });
    const draftJob = await call("create_job", a, { title: "Careers Draft Role" });
    const live = await call("create_listing", a, { job_id: open.id, board: "careers", title: "Careers Probe Role", body: "Do the work." });
    await call("create_listing", a, { job_id: draftJob.id, board: "careers", title: "Careers Draft Role", body: "x" });
    ok((await publicData.publicCareers(`probe-${stamp}`)).jobs.length === 0, "a DRAFT careers listing shows");
    await call("update_listing", a, { listing_id: live.id, status: "LIVE" });
    const page = await publicData.publicCareers(`probe-${stamp}`);
    ok(page.jobs.length === 1 && page.jobs[0].title === "Careers Probe Role", `careers lists ${JSON.stringify(page.jobs.map((j) => j.title))}`);
    const feed = await publicData.careersFeed(`probe-${stamp}`);
    ok(feed.jobs.length === 1 && feed.jobs[0].body === "Do the work." && feed.jobs[0].applyPath.startsWith("/apply/"), `the job feed: ${JSON.stringify(feed.jobs)}`);
    ok((await publicData.careersFeed("no-such-careers-page")) === null, "a feed for a careers page that doesn't exist");
    ok((await publicData.publicListing(live.applyUrl.split("/").pop())).indexable === true, "the live careers listing isn't indexable");
    ok((await publicData.publicListing(slug)).indexable === false, "an onlinejobs_ph apply link is indexable");
    await jobsData.archiveJob(a.id, open.id);
    ok((await publicData.publicCareers(`probe-${stamp}`)).jobs.length === 0, "an archived job still shows on the careers page");
    await jobsData.archiveJob(a.id, draftJob.id);
    await call("update_company", a, { careers_slug: "" });
    ok((await publicData.publicCareers(`probe-${stamp}`)) === null, "the careers page outlived its slug");
  });

  await check("a reset link works once, for its own account, and signs every browser out", async () => {
    const got = await call("get_password_reset_link", b, {});
    ok(got.account === b.email, "the link is for another account");
    const token = got.url.split("/reset/")[1];
    await db.session.create({ data: { tokenHash: `sess-${stamp}`, userId: b.id, expiresAt: new Date(Date.now() + 86400_000) } });
    await refuses(usersData.resetPassword(token, "short"), /10 characters/);
    ok(await usersData.resetIsUsable(token), "a refused password spent the link");
    await usersData.resetPassword(token, "a-long-new-password");
    ok(await usersData.userByLogin(b.email, "a-long-new-password"), "the new password doesn't sign in");
    ok((await db.session.count({ where: { userId: b.id } })) === 0, "a session survived the reset");
    await refuses(usersData.resetPassword(token, "another-long-password"), /expired or was already used/);
    const aBefore = (await db.user.findUnique({ where: { id: a.id } })).passwordHash;
    ok(aBefore === "x", "another account's password changed");
    ok((await db.passwordReset.findFirst({ where: { tokenHash: token } })) === null, "the raw token is stored");
  });
  await check("an expired reset link is refused, and an unknown email mints nothing", async () => {
    const { token } = await usersData.resetLinkFor(a.id);
    await db.passwordReset.updateMany({ where: { userId: a.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    ok(!(await usersData.resetIsUsable(token)), "an expired link shows as usable");
    await refuses(usersData.resetPassword(token, "a-long-new-password"), /expired/);
    ok((await usersData.resetLinkForEmail(`nobody-${stamp}@probe.invalid`)) === null, "a link for nobody");
  });

  await check("closing out a job is a dry run until asked", async () => {
    const dry = await call("close_out_job", a, { job_id: job.id, dry_run: true });
    ok(dry, "no dry run");
    // Left out, dry_run is true: nothing is drafted, and {sender} is filled like draft_messages fills it.
    const drafts = await db.message.count({ where: { userId: a.id } });
    const plain = await call("close_out_job", a, { job_id: job.id, subject: "About {job}", body: "Hi {first_name}, thanks. {sender}" });
    ok(plain.dryRun === true && (await db.message.count({ where: { userId: a.id } })) === drafts, "close_out_job without dry_run saved drafts");
    ok(!plain.preview || !/[{}]/.test(plain.preview.body + plain.preview.subject), "a close-out preview kept a placeholder");
    await refuses(call("close_out_job", a, { job_id: job.id, body: "Hi {first_name}, see {status_link}", dry_run: false }), /can't be filled in here/);
    ok((await db.job.findUnique({ where: { id: job.id } })).status !== "CLOSED", "a dry run closed the job");
    await call("move_stage", a, { application_id: app, stage: "HIRED" });
    await call("close_out_job", a, { job_id: job.id, close_job: true, move_to_rejected: true, dry_run: false });
    ok((await db.application.findUnique({ where: { id: app } })).stage !== "REJECTED", "close-out rejected someone with an offer");
  });

  // --- Teams -------------------------------------------------------------------
  // Teammates are real accounts made through invites, and every call they make
  // goes through the transport, where the role is enforced.
  const join = async (role, extra = {}) => {
    const inv = await call("invite_teammate", a, { email: `${role.toLowerCase()}-${stamp}@probe.invalid`, name: `Probe ${role}`, role, ...extra });
    const token = inv.link.split("/join/")[1];
    const { userId } = await teamData.acceptInvite(token, { name: `Probe ${role}`, password: "a-long-password" });
    made.push(userId);
    return { person: await db.user.findUnique({ where: { id: userId } }), token };
  };
  const job2 = await call("create_job", a, { title: "Probe Second Job", status: "OPEN" });
  const app2 = (await call("add_applicant", a, { job_id: job2.id, name: "Eve Probe", email: `eve-${stamp}@probe.invalid` })).applicationId;
  let rec = null;
  let hm = null;
  let iv = null;

  await check("an invite works once, for a new address, and seats the teammate in the owner's workspace", async () => {
    await refuses(call("invite_teammate", a, { email: a.email, role: "RECRUITER" }), /already has an account/);
    await refuses(call("invite_teammate", a, { email: `x-${stamp}@probe.invalid`, role: "HIRING_MANAGER" }), /at least one/);
    await refuses(call("invite_teammate", a, { email: `x-${stamp}@probe.invalid`, role: "OWNER" }), /one owner/);
    const joined = await join("RECRUITER");
    rec = joined.person;
    await refuses(teamData.acceptInvite(joined.token, { name: "Again", password: "a-long-password" }), /expired or was already used/);
    const seat = await teamData.seatFor(rec);
    ok(seat.userId === a.id && seat.role === "RECRUITER" && seat.personId === rec.id, "the recruiter isn't seated in A's workspace");
    const team = await call("list_team", a, {});
    ok(team.members.some((m) => m.id === rec.id && m.role === "RECRUITER"), "list_team doesn't show the recruiter");
    ok(!/passwordHash|tokenHash/.test(JSON.stringify(team)), "list_team leaks a secret");
  });

  await check("setup can't run on an instance that has people, and a listing waits for a company name", async () => {
    ok((await usersData.issueSetupCode()) === null, "a setup code was issued on an instance with accounts");
    ok(!(await db.setting.findUnique({ where: { key: "setup.codeHash" } })), "a stale setup code survived");
    await refuses(
      usersData.completeSetup({ name: "Mallory", email: `mallory-${stamp}@probe.invalid`, password: "a-long-password", companyName: "X", skipCode: true }),
      /already set up/,
    );
    ok(!(await db.user.findUnique({ where: { email: `mallory-${stamp}@probe.invalid` } })), "setup made a second owner");
    const nameless = await person("nameless");
    await db.user.update({ where: { id: nameless.id }, data: { companyName: "" } });
    const j = await call("create_job", nameless, { title: "Bookkeeper" });
    const draft = await call("create_listing", nameless, { job_id: j.id, board: "careers", title: "Bookkeeper", body: "x" });
    await refuses(call("update_listing", nameless, { listing_id: draft.id, status: "LIVE" }), /company name/);
    await call("update_company", nameless, { company_name: "Nameless Co" });
    ok((await call("update_listing", nameless, { listing_id: draft.id, status: "LIVE" })).status === "LIVE", "a named company still can't go live");
  });

  await check("the public address is an origin, owner-only, and every link a tool hands out starts with it", async () => {
    ok(settingsData.normalizeAddress("hire.acme.com/jobs?x=1") === "https://hire.acme.com", "a bare host wasn't made an https origin");
    ok(settingsData.normalizeAddress("http://localhost:3000/") === "http://localhost:3000", "a port was lost");
    await refuses(Promise.resolve().then(() => settingsData.normalizeAddress("javascript:alert(1)")), /https/);
    ok(/only works on this computer/.test(settingsData.addressWarning("http://localhost:3000")), "localhost wasn't warned about");
    ok(/isn't HTTPS/.test(settingsData.addressWarning("http://hire.acme.com")), "plain http wasn't warned about");
    await refuses(call("update_company", b, { public_address: "https://evil.example" }), /owner/);
    await db.user.update({ where: { id: a.id }, data: { role: "OWNER" } });
    const r = await call("update_company", a, { public_address: "https://hire.probe.invalid/" });
    ok(r.publicAddress === "https://hire.probe.invalid" && r.publicAddressWarning === null, "the address didn't come back as set");
    ok((await authLib.baseUrlFromRequest(new Request("http://forged.example/api/mcp/x"))) === "https://hire.probe.invalid", "a forged Host still builds links");
    await call("update_company", a, { public_address: "" });
    ok((await settingsData.publicAddress()) === null, "clearing the address didn't");
  });

  await check("sleep when idle is owner-only, and with it on an idle tick touches nothing while a busy one runs", async () => {
    await refuses(call("update_company", b, { sleep_when_idle: true }), /owner/);
    await db.user.update({ where: { id: a.id }, data: { role: "OWNER" } });
    ok((await call("update_company", a, { sleep_when_idle: true })).sleepWhenIdle === true, "it didn't turn on");
    const idle = await load("idle.ts");
    await db.setting.deleteMany({ where: { key: { startsWith: "loop." } } });
    const quiet = new Date(Date.now() + idle.IDLE_AFTER_MS + 60_000);
    let touched = 0;
    const before = idle.lastActivity().getTime();
    ok((await scheduledData.tick(quiet)) === null, "an idle tick ran the jobs");
    touched += await db.setting.count({ where: { key: { startsWith: "loop." } } });
    ok(touched === 0, "an idle tick claimed a job");
    ok((await scheduledData.tick(new Date())) !== null, "a tick right after a request didn't run");
    ok(idle.lastActivity().getTime() >= before, "activity went backwards");
    const after = idle.lastActivity().getTime();
    await scheduledData.runDue(new Date(Date.now() + 16 * 60_000));
    ok(idle.lastActivity().getTime() === after, "the loop's own queries counted as activity");
    const h = await call("instance_health", a, {});
    ok(h.sleepWhenIdle.on === true && h.usage.databaseBytes > 0 && h.usage.estimatedMonthlyUsd.total >= 0, "health doesn't report sleep and usage");
    ok(h.usage.workspaces.every((w) => !("email" in w) && typeof w.company === "string"), "usage by workspace carries more than counts and a company name");
    ok((await call("update_company", a, { sleep_when_idle: false })).sleepWhenIdle === false, "it didn't turn off");
    ok((await scheduledData.tick(quiet)) !== null, "with it off, an idle tick didn't run");
    await db.setting.deleteMany({ where: { key: { startsWith: "loop." } } });
    await db.user.update({ where: { id: a.id }, data: { role: "MEMBER" } });
  });

  await check("connection and session tokens are stored only as hashes, and a new URL retires the old", async () => {
    const conn = await connectionsData.createConnection(b.id, "Probe");
    const row = await db.connection.findUnique({ where: { id: conn.id } });
    ok(row.tokenHash !== conn.token && !JSON.stringify(row).includes(conn.token), "the raw connection token is stored");
    ok(row.hint === conn.token.slice(-4), "the hint isn't the token's last four characters");
    ok((await connectionsData.userByConnectionToken(conn.token))?.user.id === b.id, "the token doesn't resolve");
    const rotated = await connectionsData.rotateConnection(b.id, conn.id);
    ok(rotated.token && rotated.token !== conn.token, "rotating returned no new token");
    ok(!(await connectionsData.userByConnectionToken(conn.token)), "the old URL still works after rotating");
    ok((await connectionsData.userByConnectionToken(rotated.token))?.user.id === b.id, "the new URL doesn't work");
    await refuses(connectionsData.rotateConnection(a.id, conn.id), /not found|No connection/i);
    const listed = await connectionsData.primaryConnection(b.id);
    ok(!("token" in listed) || listed.token === undefined || listed.id !== conn.id, "an existing connection's token came back");
    await db.connection.delete({ where: { id: conn.id } });
    // The extension's link: one per person, a new one retires the last, and it never becomes Claude's URL.
    const ext1 = await connectionsData.extensionConnection(b.id);
    const ext2 = await connectionsData.extensionConnection(b.id);
    ok(!(await connectionsData.userByConnectionToken(ext1.token)), "the old extension link still works");
    ok((await connectionsData.userByConnectionToken(ext2.token))?.user.id === b.id, "the extension link doesn't resolve");
    ok((await db.connection.count({ where: { userId: b.id, name: connectionsData.EXTENSION_CONNECTION } })) === 1, "a person has more than one extension link");
    ok((await connectionsData.primaryConnection(b.id)).id !== ext2.id, "Settings shows the extension's link as Claude's");
    await db.connection.deleteMany({ where: { userId: b.id, name: connectionsData.EXTENSION_CONNECTION } });
  });

  await check("sign-in shuts for an hour after ten wrong passwords from one address, and only for that address", async () => {
    const from = (ip) => new Request("http://local/login", { headers: { "x-real-ip": ip } });
    const ip = `10.${parseInt(stamp, 36) % 250}.${parseInt(stamp, 36) % 199}.9`;
    const email = `locked-${stamp}@probe.invalid`;
    for (let i = 0; i < ratelimit.LOGIN_LIMITS.perAccount; i++) {
      ok(!(await ratelimit.loginLocked(from(ip), email)), `locked after only ${i} failures`);
      await ratelimit.loginFailed(from(ip), email);
    }
    ok(await ratelimit.loginLocked(from(ip), email), "still open after the limit");
    ok(await ratelimit.loginLocked(from(ip), email.toUpperCase()), "a change of case walks past the limit");
    ok(!(await ratelimit.loginLocked(from(`${ip}1`), email)), "another address is locked out too");
    ok(!(await ratelimit.loginLocked(new Request("http://local/login"), email)), "a request with no address is locked");
  });

  await check("a recruiter's own connection reaches the whole workspace, but not the team or the company settings", async () => {
    const conn = await connectionsData.createConnection(rec.id);
    const found = await connectionsData.userByConnectionToken(conn.token);
    ok(found.user.id === rec.id, "the recruiter's token resolves to someone else");
    const listed = (await rpc(found.user, { jsonrpc: "2.0", id: 1, method: "tools/list" })).result.tools.map((t) => t.name);
    ok(listed.includes("send_message") && !listed.includes("invite_teammate") && !listed.includes("update_company"), "the recruiter's tools/list is wrong");
    const jobs = await rpcCall(rec, "list_jobs");
    ok(!jobs.error && jobs.data.items.some((j) => j.id === job.id), "the recruiter can't see A's jobs");
    ok((await rpcCall(rec, "update_company", { company_name: "Taken" })).error, "a recruiter changed the company");
    ok((await rpcCall(rec, "invite_teammate", { email: `y-${stamp}@probe.invalid`, role: "RECRUITER" })).error, "a recruiter invited someone");
    const reset = await rpcCall(rec, "get_password_reset_link");
    ok(reset.data?.account === rec.email, "the reset link is for someone other than the recruiter");
  });

  await check("a hiring manager lists, reads and moves only the jobs they were given, and sees no other job in alsoAppliedTo", async () => {
    hm = (await join("HIRING_MANAGER", { job_ids: [job2.id] })).person;
    const listed = (await rpc(hm, { jsonrpc: "2.0", id: 1, method: "tools/list" })).result.tools.map((t) => t.name);
    ok(listed.length === teamRules.SCOPED_TOOLS.HIRING_MANAGER.length, `a hiring manager sees ${listed.length} tools`);
    const prompts = (await rpc(hm, { jsonrpc: "2.0", id: 1, method: "prompts/list" })).result.prompts;
    ok(prompts.length === 0, "a hiring manager sees prompts built on tools they don't have");
    const jobs = (await rpcCall(hm, "list_jobs")).data.items;
    ok(jobs.length === 1 && jobs[0].id === job2.id, "list_jobs shows a job they weren't given");
    const listedApps = await rpcCall(hm, "list_applications");
    ok(!listedApps.error, `list_applications failed: ${listedApps.error}`);
    const apps = listedApps.data.applications;
    ok(apps.length === 1 && apps[0].id === app2, "list_applications shows another job's applicants");
    ok((await rpcCall(hm, "list_applications", { job_id: job.id })).error, "filtering by another job was allowed");
    ok(/access/.test((await rpcCall(hm, "get_application", { application_id: app })).error ?? ""), "they read an applicant on another job");
    ok((await rpcCall(hm, "get_job", { job_id: job.id })).error, "they read another job");
    ok((await rpcCall(hm, "read_upload", { upload_id: (await db.upload.findFirst({ where: { userId: a.id } })).id })).error, "they opened a file on another job");
    ok((await rpcCall(hm, "move_stage", { application_id: app, stage: "REJECTED" })).error, "they moved an applicant on another job");
    ok(/isn't available/.test((await rpcCall(hm, "prep_message", { application_id: app2, kind: "OTHER" })).error ?? ""), "they reached a messaging tool");
    ok(!(await rpcCall(hm, "get_application", { application_id: app2 })).error, "they can't read their own job's applicant");
    ok(!(await rpcCall(hm, "move_stage", { application_id: app2, stage: "SCREEN" })).error, "they can't move their own job's applicant");
    ok((await rpcCall(hm, "move_stage", { application_ids: [app2, app], stage: "SCREEN" })).error, "a bulk move reached an applicant on another job");
    ok(!(await rpcCall(hm, "move_stage", { application_ids: [app2], stage: "SCREEN" })).error, "they can't bulk move their own job's applicant");
    // The same email on a job they weren't given: the owner sees it, they don't, and archiving hides it.
    const other = await call("create_job", a, { title: "Also Applied Probe Role", status: "OPEN" });
    const dup = (await call("add_applicant", a, { job_id: other.id, name: "Eve Probe", email: `eve-${stamp}@probe.invalid` })).applicationId;
    ok((await call("get_application", a, { application_id: app2 })).alsoAppliedTo.some((o) => o.applicationId === dup), "the owner doesn't see the other application");
    ok((await rpcCall(hm, "get_application", { application_id: app2 })).data.alsoAppliedTo.length === 0, "a hiring manager learned of a job they weren't given");
    await jobsData.archiveJob(a.id, other.id);
    ok(!(await call("get_application", a, { application_id: app2 })).alsoAppliedTo.some((o) => o.applicationId === dup), "an archived job's application is still listed");
  });

  await check("an interviewer sees only interviews they're on, no one's verdict, and writes only their own card", async () => {
    iv = (await join("INTERVIEWER")).person;
    await refuses(call("schedule_interview", a, { application_id: app2, title: "Panel", member_ids: [b.id] }), /isn't on this workspace's team/);
    const round = await call("schedule_interview", a, { application_id: app2, title: "Panel with the team", member_ids: [iv.id, hm.id] });
    await call("record_scorecard", a, { interview_id: round.id, interviewer: "Probe Lead", recommendation: "STRONG_NO", summary: "hidden-verdict-probe" });
    await call("set_tier", a, { application_id: app2, tier: "A" });
    await call("add_note", a, { application_id: app2, body: "hidden-note-probe" });
    const mine = (await rpcCall(iv, "list_interviews")).data.items;
    ok(mine.length === 1 && mine[0].id === round.id, `list_interviews shows ${mine.length} interviews`);
    const seen = await rpcCall(iv, "get_application", { application_id: app2 });
    ok(!seen.error, `they can't read the applicant: ${seen.error}`);
    ok(!/hidden-verdict-probe|hidden-note-probe|eve-.*@probe\.invalid|"tier"/.test(seen.text), "the interviewer sees a verdict, a note, a tier or the email");
    ok((await rpcCall(iv, "get_application", { application_id: app })).error, "they read an applicant they aren't interviewing");
    const other = await db.interview.findFirst({ where: { userId: a.id, NOT: { id: round.id } } });
    ok((await rpcCall(iv, "record_scorecard", { interview_id: other.id, interviewer: "x", recommendation: "YES" })).error, "they scored an interview they aren't on");
    const card = await rpcCall(iv, "record_scorecard", { interview_id: round.id, interviewer: "Someone Else", recommendation: "YES", summary: "Clear thinker." });
    ok(!card.error, `their own card was refused: ${card.error}`);
    ok((await db.scorecard.findUnique({ where: { id: card.data.id } })).interviewer === "Probe INTERVIEWER", "the card went in under another name");
    ok((await rpcCall(iv, "list_jobs")).error, "an interviewer reached list_jobs");
  });


  await check("A-tier alerts go to the devices whose person reaches the job, never an interviewer's, and only to a browser's push service", async () => {
    const fake = (who) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/probe-${who}-${stamp}`, keys: { p256dh: "B" + "A".repeat(86), auth: "A".repeat(22) }, label: `Probe ${who}` });
    await pushData.subscribePush(a.id, a.id, fake("owner"));
    await pushData.subscribePush(a.id, hm.id, fake("hm"));
    await pushData.subscribePush(a.id, iv.id, fake("iv"));
    await refuses(pushData.subscribePush(a.id, a.id, { ...fake("x"), endpoint: "https://10.0.0.1/push" }), /push service/);
    await refuses(pushData.subscribePush(a.id, a.id, { ...fake("y"), endpoint: "https://evil.example/fcm.googleapis.com" }), /push service/);
    const who = async (ids) => (await pushData.aTierAlerts(a.id, ids)).map((x) => x.sub.label).sort().join();
    ok((await who([app2])) === "Probe hm,Probe owner", `an A on the hiring manager's job alerts ${await who([app2])}`);
    ok((await who([app])) === "Probe owner", `an A on another job alerts ${await who([app])}`);
    ok((await pushData.aTierAlerts(b.id, [app2])).length === 0, "another workspace's id reached these applicants");
    ok((await pushData.pushStatus(hm.id)).devices.length === 1, "the hiring manager's device isn't listed");
    await pushData.unsubscribePush(hm.id);
    ok((await pushData.pushStatus(hm.id)).devices.length === 0 && (await pushData.pushStatus(a.id)).devices.length === 1, "turning off one person's alerts reached another's");
    ok(/^[A-Za-z0-9_-]{87}$/.test(await pushData.pushPublicKey()), "the instance has no VAPID public key");
    await db.pushSubscription.deleteMany({ where: { workspaceId: a.id } });
  });
  await check("webhooks tell Slack or a JSON endpoint what happened, with no contact details, only over https to a public address", async () => {
    const posts = [];
    let address = "93.184.216.34";
    const stop = fakePublicNet(() => address, (post) => posts.push(post));
    try {
      await refuses(call("set_webhooks", a, { url: "http://hooks.example.com/x" }), /https/);
      await refuses(call("set_webhooks", a, { url: "https://localhost/x" }), /public address/);
      await refuses(call("set_webhooks", a, { url: "https://10.1.2.3/x" }), /public address/);
      await refuses(call("set_webhooks", a, { url: "https://example.com/x", events: ["nope"] }), /isn't an event/);
      const slack = await call("set_webhooks", a, { url: "https://hooks.slack.com/services/T0/B0/probe" });
      ok(slack.kind === "slack" && slack.events.join() === "applied,a_tier,hired" && !slack.secret, `the Slack hook: ${JSON.stringify(slack)}`);
      const json = await call("set_webhooks", a, { url: "https://example.com/recruited", events: ["stage", "hired"] });
      ok(json.kind === "json" && json.secret, "a JSON hook has no secret");
      ok(/isn't available/.test((await rpcCall(iv, "set_webhooks")).error ?? ""), "an interviewer reached set_webhooks");
      await refuses(call("set_webhooks", b, { webhook_id: json.id, test: true }), /No webhook/);
      await refuses(call("set_webhooks", b, { webhook_id: json.id, remove: true }), /No webhook/);

      const hookJob = await call("create_job", a, { title: "Hook Probe Role", status: "OPEN" });
      const who = (await call("add_applicant", a, { job_id: hookJob.id, name: "Hana Hook", email: `hana-${stamp}@probe.invalid`, phone: "+1 555 0100" })).applicationId;
      await call("set_tier", a, { application_id: who, tier: "A" });
      await call("set_tier", a, { application_id: who, tier: "A" });
      await call("move_stage", a, { application_id: who, stage: "HIRED" });
      await notifyData.flushNotifications();
      const toSlack = posts.filter((p) => p.url.includes("hooks.slack.com"));
      const toJson = posts.filter((p) => p.url.includes("example.com"));
      ok(toSlack.length === 2 && /Hana Hook is A tier/.test(toSlack[0].body) && /was hired/.test(toSlack[1].body), `Slack got: ${toSlack.map((p) => p.body).join(" | ")}`);
      ok(toJson.length === 1 && JSON.parse(toJson[0].body).event === "hired", `the JSON hook got ${toJson.length}: a hire is one post, not a stage move as well`);
      const sig = createHmac("sha256", json.secret).update(toJson[0].body).digest("hex");
      ok(toJson[0].headers["x-recruited-signature"] === `sha256=${sig}`, "the JSON body isn't signed with the hook's secret");
      ok(!posts.some((p) => /hana-|555 0100|@probe\.invalid/.test(p.body)), "an email or phone number left in a webhook");

      // A new application through an apply link.
      posts.length = 0;
      const hookSlug = (await call("create_listing", a, { job_id: hookJob.id, board: "careers", title: "Hook Probe Role", body: "Apply below." })).applyUrl.split("/").pop();
      const applied = await publicData.submitApplication(hookSlug, { name: "Ari Apply", email: `ari-${stamp}@probe.invalid`, answers: {} });
      await notifyData.flushNotifications();
      ok(posts.length === 1 && /Ari Apply applied/.test(posts[0].body), `applying sent ${posts.length}`);
      ok(applied.applicationId, "no application");

      // Test, then a host that resolves to a private address.
      ok((await call("set_webhooks", a, { webhook_id: slack.id, test: true })).ok, "the test didn't go");
      address = "10.0.0.5";
      const blocked = await call("set_webhooks", a, { webhook_id: slack.id, test: true });
      ok(!blocked.ok && /private address/.test(blocked.error), `a private address got a post: ${JSON.stringify(blocked)}`);
      ok((await call("set_webhooks", a, {})).find((h) => h.id === slack.id).lastError, "the hook doesn't show its last failure");
      ok((await call("set_webhooks", a, { webhook_id: json.id, events: ["applied"] })).events.join() === "applied", "events weren't replaced");
      await call("set_webhooks", a, { webhook_id: slack.id, remove: true });
      await call("set_webhooks", a, { webhook_id: json.id, remove: true });
      ok((await call("set_webhooks", a, {})).length === 0, "a removed hook is still listed");
    } finally {
      stop();
      await db.webhook.deleteMany({ where: { userId: a.id } });
    }
  });

  await check("the daily brief by email goes once a local day, to the person who chose it, at their hour", async () => {
    await refuses(call("set_brief_email", a, { time_zone: "Mars/Olympus" }), /isn't a time zone/);
    await refuses(call("set_brief_email", a, { hour: 25 }), /0 to 23/);
    const mine = await call("set_brief_email", a, { on: true, hour: 8, time_zone: "Asia/Manila" });
    ok(mine.on && mine.hour === 8 && mine.timeZone === "Asia/Manila", `the setting: ${JSON.stringify(mine)}`);
    const theirs = await rpcCall(iv, "set_brief_email", { on: true, hour: 9, time_zone: "UTC" });
    ok(!theirs.error && theirs.data.to === iv.email, `an interviewer can't set their own: ${theirs.error}`);
    ok((await call("set_brief_email", a, {})).hour === 8, "a teammate's setting changed the owner's");
    ok(!briefMailData.briefDue(new Date("2026-06-01T15:00:00Z"), { briefHour: 8, timeZone: "Asia/Manila", briefSentOn: "" }).due, "due at 11pm Manila");
    ok(briefMailData.briefDue(new Date("2026-06-01T00:30:00Z"), { briefHour: 8, timeZone: "Asia/Manila", briefSentOn: "" }).due, "not due at 8:30am Manila");
    await call("set_mailbox", a, { host: "127.0.0.1", port: smtp.port, security: "none", username: "a@probe.invalid", password: "right-password", from_email: `hiring-${stamp}@probe.invalid` });
    try {
      const today = new Date();
      const at = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 0, 30));
      const before = smtp.received.length;
      await briefMailData.sendBriefs(at);
      await briefMailData.sendBriefs(new Date(at.getTime() + 15 * 60_000));
      const toA = smtp.received.slice(before).filter((m) => m.rcpt.some((r) => r.includes(a.email)));
      ok(toA.length === 1 && /Subject: Recruited:/.test(toA[0].data), `the owner got ${toA.length} briefs`);
      ok(!smtp.received.slice(before).some((m) => m.rcpt.some((r) => r.includes(iv.email))), "the interviewer got one at 12:30am their time");
      const ivSeat = await teamData.seatFor(iv);
      const ivBrief = await briefMailData.briefText(ivSeat, "UTC", new Date(), BASE);
      ok(!ivBrief || !/Hana Hook|Ari Apply|eve-/.test(ivBrief.text), "an interviewer's brief names someone they don't interview");
    } finally {
      await call("set_brief_email", a, { on: false });
      await rpcCall(iv, "set_brief_email", { on: false });
      await call("set_mailbox", a, { disconnect: true });
    }
  });

  await check("an @mention in a note reaches a teammate who can open the applicant, shows on their Today, and no one else", async () => {
    const hmHandle = hm.email.split("@")[0];
    const ivHandle = iv.email.split("@")[0];
    const note = await call("add_note", a, { application_id: app2, body: `@${hmHandle} can you call her? cc @${ivHandle} @nobody` });
    ok(note.mentioned === 1 && note.unmatched.includes(ivHandle) && note.unmatched.includes("nobody"), `mentions: ${JSON.stringify(note)}`);
    const row = await db.note.findUnique({ where: { id: note.id } });
    ok(row.mentions.length === 1 && row.mentions[0] === hm.id && row.authorId === a.id, "the note's mentions or author are wrong");
    const theirs = await appsData.mentionsFor(a.id, hm.id, { jobIds: [job2.id] });
    ok(theirs.length === 1 && theirs[0].applicationId === app2 && theirs[0].viaClaude, "the mention isn't on their Today");
    const offJob = await call("add_note", a, { application_id: app, body: `@${hmHandle} have a look` });
    ok(offJob.mentioned === 0 && offJob.unmatched.includes(hmHandle), "a hiring manager was mentioned on a job they can't open");
    ok((await appsData.mentionsFor(b.id, hm.id)).length === 0, "another workspace sees the mention");
  });

  await check("a snooze keeps an applicant off the brief until it wakes, and a hiring manager snoozes only their own job's applicants", async () => {
    await call("set_tier", a, { application_id: app2, tier: null });
    await db.application.update({ where: { id: app2 }, data: { proposedTier: "B", proposedReason: "Probe." } });
    const listedIn = async () => (await call("daily_brief", a, {})).proposalsToDecide.items.some((x) => x.applicationId === app2);
    ok(await listedIn(), "the proposal isn't on the brief to begin with");
    const later = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString();
    const snoozed = await call("snooze_applicants", a, { application_id: app2, until: later });
    ok(snoozed.snoozed === 1, "snooze_applicants didn't snooze");
    ok(!(await listedIn()), "a snoozed applicant is still on the brief");
    ok((await call("daily_brief", a, {})).snoozed >= 1, "the brief doesn't count the snoozed");
    await refuses(call("snooze_applicants", a, { application_id: app2, until: "2020-01-01" }), /in the past/);
    await call("snooze_applicants", a, { application_id: app2, until: null });
    ok(await listedIn(), "waking didn't bring them back");
    ok(!(await rpcCall(hm, "snooze_applicants", { application_id: app2, until: later })).error, "a hiring manager can't snooze their own job's applicant");
    ok((await rpcCall(hm, "snooze_applicants", { application_ids: [app2, app], until: later })).error, "a hiring manager snoozed an applicant on another job");
    await call("snooze_applicants", a, { application_id: app2, until: null });
  });

  await check("replies from applicants are filed under their application from the inbox, and nothing else is kept", async () => {
    await refuses(call("set_mailbox", a, { imap_host: "imap.example.com" }), /Connect the mailbox first/);
    await call("set_mailbox", a, { host: "127.0.0.1", port: smtp.port, security: "none", username: "a@probe.invalid", password: "right-password", from_email: `hiring-${stamp}@probe.invalid` });
    try {
      // A server that isn't there: nothing is saved.
      await refuses(call("set_mailbox", a, { imap_host: "127.0.0.1", imap_port: 1 }), /Couldn't reach/);
      ok((await call("set_mailbox", a, {})).replies.on === false, "replies turned on after a failed sign-in");
      const replyJob = await call("create_job", a, { title: "Reply Probe Role", status: "OPEN" });
      const rid = (await call("add_applicant", a, { job_id: replyJob.id, name: "Rae Reply", email: `rae-${stamp}@probe.invalid` })).applicationId;
      const mails = [
        { messageId: `<r1-${stamp}@probe>`, from: `RAE-${stamp}@probe.invalid`, subject: "Re: Interview", date: new Date(), text: "Tuesday works.\n\nOn Mon, Dana wrote:\n> Does Tuesday work?" },
        { messageId: `<r2-${stamp}@probe>`, from: `stranger-${stamp}@probe.invalid`, subject: "Newsletter", date: new Date(), text: "Buy now" },
      ];
      ok((await repliesData.fileReplies(a.id, mails)) === 1, "the wrong number of emails were filed");
      ok((await repliesData.fileReplies(a.id, mails)) === 0, "the same email was filed twice");
      ok((await repliesData.fileReplies(b.id, mails)) === 0, "another workspace filed A's applicant's reply");
      ok((await db.message.count({ where: { body: { contains: "Buy now" } } })) === 0, "mail from a stranger was stored");
      const got = await call("get_application", a, { application_id: rid, timeline: true });
      const reply = got.messages.find((m) => m.kind === "REPLY");
      ok(reply && reply.status === "RECEIVED" && reply.body === "Tuesday works.", `the reply: ${JSON.stringify(reply)}`);
      ok(got.timeline.some((e) => e.text === "They replied"), "the history doesn't show the reply");
      ok((await call("daily_brief", a, {})).repliesFromApplicants.items.some((m) => m.applicationId === rid), "the brief doesn't list the reply");
      await refuses(call("send_message", a, { message_id: reply.id }), /reply from the applicant/);
      await refuses(messagesData.updateMessage(a.id, reply.id, { body: "edited" }), /stays as they wrote it/);
      await refuses(messagesData.deleteDraft(a.id, reply.id), /stay in the record/);
      await refuses(call("save_message", a, { application_id: rid, kind: "OTHER", body: "x", status: "RECEIVED" }));
      await call("set_mailbox", a, { replies: false });
    } finally {
      await call("set_mailbox", a, { disconnect: true });
    }
  });

  await check("an applicant withdraws from their status page: out of the running, interviews cancelled, the team told", async () => {
    const wJob = await call("create_job", a, { title: "Withdraw Probe Role", status: "OPEN" });
    const wid = (await call("add_applicant", a, { job_id: wJob.id, name: "Wes Withdraw", email: `wes-${stamp}@probe.invalid` })).applicationId;
    await call("schedule_interview", a, { application_id: wid, title: "First call", scheduled_at: new Date(Date.now() + 3 * 86_400_000).toISOString() });
    const token = (await db.application.findUnique({ where: { id: wid } })).screenToken;
    ok((await publicData.publicApplicantStatus(token)).canWithdraw, "the status page doesn't offer to withdraw");
    await publicData.withdrawApplication(token);
    await publicData.withdrawApplication(token);
    const got = await call("get_application", a, { application_id: wid, timeline: true });
    ok(got.stage === "REJECTED" && got.withdrawnAt, `after withdrawing: ${got.stage}`);
    ok(got.timeline.some((e) => /Withdrew/.test(e.text)), "the history doesn't say they withdrew");
    ok((await db.interview.findFirst({ where: { applicationId: wid } })).status === "CANCELLED", "their interview wasn't cancelled");
    ok((await db.stageChange.count({ where: { applicationId: wid, to: "REJECTED" } })) === 1, "withdrawing twice moved them twice");
    const page = await publicData.publicApplicantStatus(token);
    ok(page.status === "closed" && page.withdrawnAt && !page.canWithdraw, "the status page doesn't show the withdrawal");
    ok((await call("daily_brief", a, {})).withdrew.items.some((x) => x.applicationId === wid), "the brief doesn't say who withdrew");
    // Their screening links close with the application.
    const wForm = await call("create_screening_form", a, { job_id: wJob.id, name: "Follow-up", questions: [{ id: "why", label: "Why?", type: "short_text", required: true }] });
    const wSlug = (await db.form.findUnique({ where: { id: wForm.id ?? wForm.formId ?? wForm.form?.id } })).slug;
    ok(!(await publicData.publicScreening(wSlug, token)), "a withdrawn applicant's screening form still opens");
    await refuses(publicData.submitScreening(wSlug, token, { answers: { why: "Still here" } }), /isn't valid/);
    // Closing out the job drafts no "not this time" for someone who withdrew, and moves nobody twice.
    const rita = (await call("add_applicant", a, { job_id: wJob.id, name: "Rita Rejected", email: `rita-${stamp}@probe.invalid` })).applicationId;
    await call("move_stage", a, { application_id: rita, stage: "REJECTED" });
    const closed = await call("close_out_job", a, { job_id: wJob.id, move_to_rejected: true, dry_run: false });
    ok(!closed.applicants.some((x) => x.applicationId === wid) && closed.applicants.some((x) => x.applicationId === rita), `close-out drafted for ${closed.applicants.map((x) => x.name)}`);
    ok((await db.message.count({ where: { applicationId: wid, kind: "REJECTION" } })) === 0, "a rejection was drafted for someone who withdrew");
    ok((await db.stageChange.count({ where: { applicationId: rita, to: "REJECTED" } })) === 1, "close-out moved someone already rejected again");
    await refuses(publicData.withdrawApplication("not-a-token"), /isn't valid/);
    const hired = (await call("add_applicant", a, { job_id: wJob.id, name: "Hal Hired", email: `hal-${stamp}@probe.invalid` })).applicationId;
    await call("move_stage", a, { application_id: hired, stage: "HIRED" });
    await refuses(publicData.withdrawApplication((await db.application.findUnique({ where: { id: hired } })).screenToken), /hired/);
  });

  await check("a draft sent later goes at 9am the applicant's time, once, and not before it's due", async () => {
    await call("set_mailbox", a, { host: "127.0.0.1", port: smtp.port, security: "none", username: "a@probe.invalid", password: "right-password", from_email: `hiring-${stamp}@probe.invalid` });
    try {
      const lJob = await call("create_job", a, { title: "Later Probe Role", status: "OPEN" });
      const lid = (await call("add_applicant", a, { job_id: lJob.id, name: "Lou Later", email: `lou-${stamp}@probe.invalid` })).applicationId;
      await db.candidate.updateMany({ where: { email: `lou-${stamp}@probe.invalid` }, data: { timeZone: "Asia/Manila" } });
      const draft = await call("save_message", a, { application_id: lid, kind: "OTHER", subject: "Hello", body: "A note for the morning." });
      const later = await call("send_message", a, { message_id: draft.id, send_at: "morning" });
      ok(later.status === "DRAFT" && new Date(later.sendAt).getUTCHours() === 1, `morning in Manila is ${later.sendAt}`);
      await refuses(call("send_message", a, { message_id: draft.id, send_at: "2020-01-01T00:00:00Z" }), /passed/);
      await refuses(call("send_message", b, { message_id: draft.id, send_at: "morning" }), /No message/);
      const before = smtp.received.length;
      await mailboxData.sendScheduled(new Date());
      ok(smtp.received.length === before, "it went before its time");
      const due = new Date(new Date(later.sendAt).getTime() + 60_000);
      await mailboxData.sendScheduled(due);
      await mailboxData.sendScheduled(due);
      ok(smtp.received.length === before + 1, `it went ${smtp.received.length - before} times`);
      const sent = await db.message.findUnique({ where: { id: draft.id } });
      ok(sent.status === "SENT" && sent.sendAt === null, "it wasn't marked sent");
      await refuses(call("send_message", a, { message_id: draft.id, send_at: "morning" }), /Only a draft/);
      const second = await call("save_message", a, { application_id: lid, kind: "OTHER", body: "Never mind." });
      await call("send_message", a, { message_id: second.id, send_at: "morning" });
      ok((await call("send_message", a, { message_id: second.id, send_at: "" })).sendAt === null, "'' didn't take it off the schedule");
    } finally {
      await call("set_mailbox", a, { disconnect: true });
    }
  });

  await check("someone who passed every must-have on a job with a screening form is suggested for screening until an invite is drafted", async () => {
    const sJob = await call("create_job", a, { title: "Screen Probe Role", status: "OPEN" });
    const sid = (await call("add_applicant", a, { job_id: sJob.id, name: "Sam Screen", email: `sam-${stamp}@probe.invalid` })).applicationId;
    await db.application.update({ where: { id: sid }, data: { qualified: true } });
    const listed = async () => (await call("daily_brief", a, {})).readyForScreening.items.some((x) => x.applicationId === sid);
    ok(!(await listed()), "suggested for screening on a job with no screening form");
    await call("create_screening_form", a, { job_id: sJob.id, name: "A few questions", questions: [{ id: "q", label: "Why this role?", type: "short_text" }] });
    ok(await listed(), "not suggested once the job has a screening form");
    await call("save_message", a, { application_id: sid, kind: "SCREENING_INVITE", body: "Here's the form." });
    ok(!(await listed()), "still suggested after the invite was drafted");
  });

  await check("an applicant reads and answers an extended offer on their own page; drafts, old versions and other workspaces can't be", async () => {
    const oJob = await call("create_job", a, { title: "Offer Page Probe Role", status: "OPEN" });
    const oid = (await call("add_applicant", a, { job_id: oJob.id, name: "Ola Offer", email: `ola-${stamp}@probe.invalid` })).applicationId;
    const v1 = await call("record_offer", a, { application_id: oid, pay_amount: 40000, pay_currency: "PHP", pay_period: "month", hours: "40 a week" });
    ok(v1.link && /\/offer\//.test(v1.link) && !("token" in v1), `record_offer's link: ${v1.link}`);
    const t1 = v1.link.split("/offer/")[1];
    const draft = await publicData.publicOffer(t1);
    ok(draft.state === "not_ready" && draft.terms === null, "a DRAFT offer shows its terms");
    await refuses(publicData.answerOffer(t1, { accept: true, name: "Ola Offer" }), /can't be answered/);
    const v2 = await call("record_offer", a, { application_id: oid, pay_amount: 45000 });
    await call("record_offer", a, { offer_id: v2.id, status: "EXTENDED" });
    const t2 = v2.link.split("/offer/")[1];
    ok((await publicData.publicOffer(t1)).state === "replaced", "the old version's link still offers it");
    await refuses(publicData.answerOffer(t1, { accept: true, name: "Ola Offer" }), /replaced/);
    const page = await publicData.publicOffer(t2);
    ok(page.state === "extended" && /45,000/.test(page.terms.pay) && page.terms.hours === "40 a week", `the page: ${JSON.stringify(page)}`);
    ok(!JSON.stringify(page).includes(`ola-${stamp}`), "the offer page shows the applicant's email");
    await refuses(publicData.answerOffer(t2, { accept: true, name: " " }), /full name/);
    await publicData.answerOffer(t2, { accept: true, name: "Ola  Offer" });
    await publicData.answerOffer(t2, { accept: false });
    const row = await db.offer.findUnique({ where: { id: v2.id } });
    ok(row.status === "ACCEPTED" && row.answeredBy === "applicant" && row.acceptedName === "Ola Offer", `after accepting then declining: ${row.status} ${row.acceptedName}`);
    ok((await db.application.findUnique({ where: { id: oid } })).stage !== "HIRED", "accepting hired them");
    ok((await call("daily_brief", a, {})).offersAnswered.items.some((x) => x.applicationId === oid && x.answer === "ACCEPTED"), "the brief doesn't show the answer");
    const prep = await call("prep_message", a, { application_id: oid, kind: "OFFER" });
    ok(prep.offer.link === v2.link, "prep_message doesn't give the latest version's link");
    await refuses(call("prep_message", b, { application_id: oid, kind: "OFFER" }));
    ok((await publicData.publicOffer("nope")) === null, "a made-up token found an offer");
  });

  await check("a referral link credits the teammate, a hire lists its handoff, and an evergreen job skips closing", async () => {
    const rJob = await call("create_job", a, { title: "Referral Probe Role", status: "OPEN" });
    const rListing = await call("create_listing", a, { job_id: rJob.id, board: "careers", title: "Referral Probe Role", body: "Come work with us." });
    await call("update_listing", a, { listing_id: rListing.id, status: "LIVE" });
    const rSlug = rListing.applyUrl.split("/").pop();
    const mine = (await call("get_listing", a, { listing_id: rListing.id })).referralUrl;
    const code = new URL(mine).searchParams.get("ref");
    ok(code && mine.startsWith(rListing.applyUrl), `referralUrl: ${mine}`);
    ok((await call("get_listing", a, { listing_id: rListing.id })).referralUrl === mine, "the code changed on a second read");
    const theirs = await teamData.referralCode(b.id, b.id);
    const bare = (name, email, ref) => ({ name, email, answers: {}, telemetry: {}, recorded: false, durationMs: 0, ref });
    const viaRef = await publicData.submitApplication(rSlug, bare("Rae Referred", `rae-${stamp}@probe.invalid`, code));
    const viaOther = await publicData.submitApplication(rSlug, bare("Oli Other", `oli-${stamp}@probe.invalid`, theirs));
    ok((await call("get_application", a, { application_id: viaRef.applicationId })).referredBy, "the referral wasn't recorded");
    ok((await call("get_application", a, { application_id: viaOther.applicationId })).referredBy === null, "another workspace's code was credited");
    const report = await call("listing_report", a, { job_id: rJob.id });
    ok(report.referrals.length === 1 && report.referrals[0].applicants === 1, `referrals: ${JSON.stringify(report.referrals)}`);

    const hJob = await call("create_job", a, { title: "Handoff Probe Role", status: "OPEN" });
    const hired = (await call("add_applicant", a, { job_id: hJob.id, name: "Hal Hired", email: `hal-${stamp}@probe.invalid` })).applicationId;
    await call("add_applicant", a, { job_id: hJob.id, name: "Wyn Waiting", email: `wyn-${stamp}@probe.invalid` });
    ok((await call("get_application", a, { application_id: hired })).handoff === null, "a handoff before the hire");
    await call("move_stage", a, { application_id: hired, stage: "HIRED" });
    let h = (await call("get_application", a, { application_id: hired })).handoff;
    ok(h && h.of === 5 && h.done === 0 && h.items.find((x) => x.key === "others").how.startsWith("1 applicant"), `handoff: ${JSON.stringify(h)}`);
    ok((await call("daily_brief", a, {})).handoffsOpen.items.some((x) => x.applicationId === hired && x.next === "Offer accepted"), "the brief doesn't list the open handoff");
    const o = await call("record_offer", a, { application_id: hired, pay_amount: 1000, start_date: "2027-01-04" });
    await call("record_offer", a, { offer_id: o.id, status: "ACCEPTED" });
    await call("close_out_job", a, { job_id: hJob.id, close_job: true, dry_run: false });
    h = (await call("get_application", a, { application_id: hired })).handoff;
    ok(h.done === 4 && !h.items.find((x) => x.key === "welcome").done, `after the offer and close-out: ${JSON.stringify(h)}`);
    await call("update_job", a, { job_id: hJob.id, evergreen: true, status: "OPEN" });
    h = (await call("get_application", a, { application_id: hired })).handoff;
    ok(h.of === 3 && !h.items.some((x) => x.key === "closed"), "an evergreen job still asks to close");
    ok((await call("get_job", a, { job_id: hJob.id })).evergreen === true, "evergreen didn't save");
    await jobsData.archiveJob(a.id, hJob.id);
    await jobsData.archiveJob(a.id, rJob.id);
  });

  await check("Recent from Claude downloads as CSV, with formulas defused, and only the workspace's own", async () => {
    await db.toolCall.create({ data: { userId: a.id, personId: a.id, tool: "add_note", ok: true } });
    await db.toolCall.create({ data: { userId: b.id, personId: b.id, tool: "add_note", ok: true } });
    const csv = await activityData.toolCallsCsv(a.id, new Map([["add_note", "=HYPERLINK(1)"]]));
    const lines = csv.trim().split("\r\n");
    ok(lines[0].startsWith('"When (UTC)"') && lines.length >= 2, "the CSV has no header or rows");
    ok(csv.includes(`"'=HYPERLINK(1)"`), "a cell starting with = wasn't defused");
    ok(!csv.includes("Probe b"), "B's activity is in A's CSV");
  });

  await check("the owner changes a role, withdraws an invite and removes a teammate, whose connection then stops", async () => {
    const changed = await call("update_teammate", a, { teammate_id: hm.id, role: "RECRUITER" });
    ok(changed.role === "RECRUITER" && changed.jobIds.length === 0, "the role didn't change");
    ok((await rpcCall(hm, "list_jobs")).data.items.length >= 2, "a promoted teammate still sees only one job");
    await refuses(call("update_teammate", a, { teammate_id: a.id, remove: true }), /owner/);
    const inv = await call("invite_teammate", a, { email: `later-${stamp}@probe.invalid`, role: "INTERVIEWER" });
    const open = (await call("list_team", a, {})).invites.find((i) => i.email === `later-${stamp}@probe.invalid`);
    await call("update_teammate", a, { invite_id: open.id });
    ok(!(await teamData.inviteByToken(inv.link.split("/join/")[1])), "a withdrawn invite still opens");
    const conn = await connectionsData.createConnection(iv.id);
    await call("update_teammate", a, { teammate_id: iv.id, remove: true });
    ok(!(await db.user.findUnique({ where: { id: iv.id } })), "the removed teammate's account is still there");
    ok(!(await connectionsData.userByConnectionToken(conn.token)), "the removed teammate's connection still works");
  });

  await check("every tool a role list names exists", async () => {
    const names = new Set(TOOLS.map((t) => t.name));
    const named = [...teamRules.OWNER_TOOLS, ...teamRules.SCOPED_TOOLS.HIRING_MANAGER, ...teamRules.SCOPED_TOOLS.INTERVIEWER];
    const unknown = named.filter((n) => !names.has(n));
    ok(!unknown.length, `src/lib/team.ts names tools that don't exist: ${unknown.join(", ")}`);
  });

  await check("create_job from a starter makes the role, its form and draft listings, keeps what you gave, and invents no pay", async () => {
    const made = await call("create_job", a, { starter: "bookkeeper", salary_min: 500, salary_currency: "USD", salary_period: "month" });
    const j = await db.job.findUnique({ where: { id: made.id }, include: { forms: true, listings: true } });
    ok(j.title === "Bookkeeper" && j.employmentType === "part_time" && j.salaryMin === 500 && j.rubric, "the starter's fields or the given pay didn't land");
    ok(j.forms.length === 1 && j.forms[0].questions.length === 3, "the starter's form isn't there");
    ok(j.listings.length === 3 && j.listings.every((l) => l.status === "DRAFT") && j.listings.some((l) => l.board === "careers"), `listings: ${j.listings.map((l) => `${l.board} ${l.status}`)}`);
    // The pay given is written in; the hours, not given, stay to be set. Nothing is guessed.
    ok(/Pay: USD 500 per month\./.test(j.description) && /Hours: to be set\./.test(j.description) && !/^To be set\./m.test(j.description), "the description doesn't say the pay given, or says it's to be set");
    const named = await call("create_job", a, { starter: "support", title: "Night shift support" });
    const namedJob = await db.job.findUnique({ where: { id: named.id } });
    ok(namedJob.title === "Night shift support", "a given title lost to the starter's");
    ok(/To be set\./.test(namedJob.description) && !/Pay:/.test(namedJob.description), "without pay, the starter's description doesn't say pay is to be set");
    await refuses(call("create_job", a, { starter: "astronaut" }), /starter is one of/);
    await refuses(call("create_job", a, {}), /title/);
    await db.job.deleteMany({ where: { id: { in: [made.id, named.id] } } });
  });

  await check("create_job copy_from duplicates a role's form, stages and listings as drafts, without applicants, and not across workspaces", async () => {
    await call("update_job", a, { job_id: job.id, stages: [{ label: "Phone screen", stage: "SCREEN" }] });
    const made = await call("create_job", a, { copy_from: job.id, salary_max: 1200 });
    const [orig, copy] = await Promise.all(
      [job.id, made.id].map((id) => db.job.findUnique({ where: { id }, include: { forms: true, listings: true, applications: true } })),
    );
    ok(copy.title === `${orig.title} (copy)` && copy.status === "DRAFT" && copy.rubric === orig.rubric && copy.salaryMax === 1200 && copy.salaryMin === orig.salaryMin, "the copy's fields are wrong");
    ok(JSON.stringify(copy.steps) === JSON.stringify(orig.steps), "the stages didn't come across");
    ok(copy.forms.length === orig.forms.length && copy.forms.every((f) => !orig.forms.some((o) => o.slug === f.slug)), "forms weren't copied with new links");
    ok(copy.listings.length === orig.listings.length && copy.listings.every((l) => l.status === "DRAFT" && !l.externalUrl && l.spendCents === 0 && !orig.listings.some((o) => o.slug === l.slug)), "listings weren't copied as fresh drafts");
    ok(copy.applications.length === 0, "applicants came with the copy");
    await refuses(call("create_job", b, { copy_from: job.id }), /not found|No job/i);
    await refuses(call("create_job", a, { copy_from: job.id, starter: "support" }), /not both/);
    await db.job.delete({ where: { id: made.id } });
    await call("update_job", a, { job_id: job.id, stages: [] });
  });

  await check("every stage move is recorded, and hiring_report counts the funnel, the times and the sources", async () => {
    const extra = await call("add_applicant", a, { job_id: job.id, name: "Rhys Report", email: `report-${stamp}@probe.invalid`, source: "referral" });
    const id = extra.applicationId;
    await appsData.moveStage(a.id, id, "SCREEN");
    await appsData.moveStage(a.id, id, "SCREEN");
    ok((await db.stageChange.count({ where: { applicationId: id } })) === 1, "a move within a stage was recorded as a change");
    await appsData.moveMany(a.id, [id], "INTERVIEW");
    await appsData.moveStage(a.id, id, "HIRED");
    const changes = await db.stageChange.findMany({ where: { applicationId: id }, orderBy: { at: "asc" } });
    ok(changes.map((c) => `${c.from}>${c.to}`).join(",") === "NEW>SCREEN,SCREEN>INTERVIEW,INTERVIEW>HIRED", `recorded ${changes.map((c) => `${c.from}>${c.to}`)}`);
    const r = await call("hiring_report", a, { job_id: job.id });
    const live = await db.application.count({ where: { userId: a.id, jobId: job.id, archivedAt: null } });
    ok(r.applied === live && r.funnel[0].reached === live, `applied ${r.applied}, NEW reached ${r.funnel[0].reached}, ${live} live`);
    ok(r.hires >= 1 && r.medianDaysToHire !== null, `hires ${r.hires}, time to hire ${r.medianDaysToHire}`);
    ok(r.medianDaysInStage.find((x) => x.stage === "SCREEN").stays >= 1, "time in Screen wasn't measured");
    ok(r.sources.some((x) => x.source === "referral" && x.hires >= 1), `sources ${JSON.stringify(r.sources)}`);
    await refuses(reportsData.hiringReport(b.id, { jobId: job.id }));
    ok((await reportsData.hiringReport(b.id, {})).applied === 0, "another workspace's report counts A's applicants");
    await appsData.moveStage(a.id, id, "REJECTED");
  });

  await check("a workspace export restores into an empty workspace, with its files, and nowhere else", async () => {
    const counts = (await call("export_workspace", a, { counts_only: true })).counts;
    ok(counts.Job >= 1 && counts.Application >= 2 && counts.Answer >= 1, `the export counted ${JSON.stringify(counts)}`);
    const viaTool = await call("export_workspace", a, {});
    ok(viaTool.data.Upload.length > 0 && viaTool.data.Upload.every((u) => !("data" in u)), "the tool's export carries file bytes");
    ok(viaTool.excluded.some((e) => /Connection/.test(e)) && !JSON.stringify(viaTool).includes("passwordHash"), "the export carries a credential or doesn't say what it leaves out");
    const other = await transferData.exportWorkspace(b.id, { withFiles: true });
    ok(!JSON.stringify(other.data).includes(job.id), "another workspace's export carries A's job");

    const full = await transferData.exportWorkspace(a.id, { withFiles: true });
    const c = await person("c");
    await db.user.update({ where: { id: c.id }, data: { companyName: "" } });
    const dry = await call("import_workspace", c, { document: JSON.parse(JSON.stringify(full)), dry_run: true });
    ok(dry.dryRun && dry.created.Application === full.counts.Application, `the dry run counted ${JSON.stringify(dry.created)}`);
    ok((await db.job.count({ where: { userId: c.id } })) === 0, "the dry run wrote");
    const done = await call("import_workspace", c, { document: JSON.parse(JSON.stringify(full)), dry_run: false });
    ok(done.newAddresses > 0, "links already taken on this instance kept their address");
    for (const model of ["Job", "Listing", "Form", "Application", "Answer", "Upload", "Message", "Interview"]) {
      const n = await db[model[0].toLowerCase() + model.slice(1)].count({ where: { userId: c.id } });
      ok(n === full.counts[model], `${model}: ${n} restored of ${full.counts[model]}`);
    }
    const file = await db.upload.findFirst({ where: { userId: c.id } });
    ok(file && Buffer.from(file.data).equals(Buffer.from(PNG)), "a restored file's bytes differ");
    const restored = await db.application.findFirst({ where: { userId: c.id }, include: { job: true, candidate: true } });
    ok(restored.job.userId === c.id && restored.candidate.userId === c.id, "a restored applicant points into another workspace");
    ok((await db.user.findUnique({ where: { id: c.id } })).companyName === (await db.user.findUnique({ where: { id: a.id } })).companyName, "the company name didn't come across");
    await refuses(call("import_workspace", c, { document: full, dry_run: false }), /already has/);
    await refuses(call("import_workspace", b, { document: { format: "something-else" } }), /isn't a Recruited/);
  });

  await check("a nightly backup goes to the owner's bucket, signed, and restores; a bad key saves nothing and the secret never comes back", async () => {
    // A bucket on 127.0.0.1 that checks every request's signature the way S3 does, with the one secret it knows.
    const SECRET = "probe-secret-key";
    const objects = new Map();
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        const auth = String(req.headers.authorization ?? "");
        const signed = /SignedHeaders=([^,]+)/.exec(auth)?.[1].split(";") ?? [];
        const headers = Object.fromEntries(signed.map((h) => [h, String(req.headers[h] ?? "")]));
        const region = /Credential=[^/]+\/\d+\/([^/]+)\//.exec(auth)?.[1] ?? "";
        const expected = s3.signV4({ method: req.method, path: decodeURIComponent(req.url), headers, region, accessKeyId: "probe-key-id", secretAccessKey: SECRET });
        const hashOk = headers["x-amz-content-sha256"] === createHash("sha256").update(body).digest("hex");
        if (auth !== expected || !hashOk) {
          res.writeHead(403).end("<Error><Code>SignatureDoesNotMatch</Code><Message>The request signature we calculated does not match.</Message></Error>");
          return;
        }
        objects.set(req.url, body);
        res.writeHead(200).end();
      });
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const endpoint = `http://127.0.0.1:${server.address().port}`;
    try {
      const target = { endpoint, bucket: "probe-bucket", region: "auto", prefix: "nightly", access_key_id: "probe-key-id" };
      ok((await call("set_offsite_backup", a, {})).on === false, "a backup is on before any was set");
      await refuses(call("set_offsite_backup", a, { ...target, secret_access_key: "wrong" }), /SignatureDoesNotMatch/);
      ok((await db.offsiteBackup.count({ where: { userId: a.id } })) === 0, "a target that refused the test upload was saved");
      await refuses(call("set_offsite_backup", a, { ...target, endpoint: "ftp://example.invalid", secret_access_key: SECRET }), /https/);
      const on = await call("set_offsite_backup", a, { ...target, secret_access_key: SECRET });
      ok(on.on && on.prefix === "nightly/" && objects.has("/probe-bucket/nightly/recruited-test.txt"), `it didn't save after a good test upload: ${JSON.stringify(on)}`);
      ok(!JSON.stringify(on).includes(SECRET) && !JSON.stringify(await call("set_offsite_backup", a, {})).includes(SECRET), "the secret came back");
      const ran = await call("set_offsite_backup", a, { run_now: true });
      ok(ran.lastFile && !ran.lastError && ran.lastBytes > 0, `run_now didn't upload: ${JSON.stringify(ran)}`);
      const doc = JSON.parse(objects.get(`/probe-bucket/${ran.lastFile}`).toString());
      const empty = await person("offsite-restore");
      const dry = await transferData.importWorkspace(empty.id, doc, { dryRun: true });
      ok(dry.created.Job === doc.counts.Job && doc.counts.Job >= 1, "the uploaded backup doesn't restore");
      ok((await offsiteData.runDueOffsiteBackups()).uploaded === 0, "the loop uploaded again within the day");
      const tomorrow = await offsiteData.runDueOffsiteBackups(new Date(Date.now() + offsiteData.EVERY_MS + 60_000));
      ok(tomorrow.uploaded >= 1, `a day later the loop uploaded ${JSON.stringify(tomorrow)}`);
      ok((await call("set_offsite_backup", b, {})).on === false, "another workspace sees A's backup");
      ok(!teamRules.toolAllowed("RECRUITER", "set_offsite_backup"), "a recruiter can point the backup somewhere");
      ok(transferData.COVERAGE.OffsiteBackup.startsWith("skipped"), "a backup carries the bucket's secret");
      ok((await call("set_offsite_backup", a, { remove: true })).on === false, "remove didn't turn it off");
    } finally {
      await db.offsiteBackup.deleteMany({ where: { userId: { in: made } } });
      server.close();
    }
  });

  await check("restore drill: the sample workspace survives a backup, a restore and a second backup unchanged", async () => {
    // What a self-hoster does when a host dies: download, restore somewhere empty. Every
    // kind of record in the sample goes through the same JSON a download carries, and the
    // restored workspace's own backup must say the same thing, ids and addresses aside.
    const src = await person("drill-src");
    const dst = await person("drill-dst");
    await db.user.update({ where: { id: dst.id }, data: { companyName: "" } }); // a blank company takes the backup's
    await sampleData.loadSampleWorkspace(src.id);
    const first = JSON.parse(JSON.stringify(await transferData.exportWorkspace(src.id, { withFiles: true })));
    const kinds = Object.entries(first.counts).filter(([, n]) => n > 0).map(([m]) => m);
    ok(kinds.length >= 6, `the sample only carries ${kinds.join(", ")}`);
    await transferData.importWorkspace(dst.id, first);
    const second = JSON.parse(JSON.stringify(await transferData.exportWorkspace(dst.id, { withFiles: true })));
    ok(JSON.stringify(second.counts) === JSON.stringify(first.counts), `counts differ: ${JSON.stringify(first.counts)} then ${JSON.stringify(second.counts)}`);
    // Ids are new and a taken public address gets a new one; everything else must match.
    const strip = (v) =>
      Array.isArray(v) ? v.map(strip) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !/^id$|Ids?$|slug|token/i.test(k)).map(([k, x]) => [k, strip(x)])) : v;
    const rows = (doc, model) => doc.data[model].map((r) => JSON.stringify(strip(r))).sort();
    for (const model of Object.keys(first.data)) {
      const a1 = rows(first, model);
      const a2 = rows(second, model);
      const diff = a1.find((r, i) => r !== a2[i]);
      ok(!diff, `${model} changed in the round trip: ${diff?.slice(0, 160)}`);
    }
    ok(JSON.stringify(strip(second.company)) === JSON.stringify(strip(first.company)), "the company settings changed");
  });

  await check("Google and emailed links sign in existing accounts only, and only the instance owner sets Google up", async () => {
    await refuses(call("set_google_sign_in", b, { client_id: "x.apps.googleusercontent.com", client_secret: "GOCSPX-probe-secret-1" }), /owner/);
    await db.user.update({ where: { id: a.id }, data: { role: "OWNER" } });
    const off = await call("set_google_sign_in", a, {});
    ok(off.on === false && off.redirectUri === `${BASE}/api/auth/google/callback`, `status is ${JSON.stringify(off)}`);
    await refuses(call("set_google_sign_in", a, { client_id: "not-a-client", client_secret: "GOCSPX-probe-secret-1" }), /client ID/);
    const clientId = "123-probe.apps.googleusercontent.com";
    const on = await call("set_google_sign_in", a, { client_id: clientId, client_secret: "GOCSPX-probe-secret-1" });
    ok(on.on === true && !JSON.stringify(on).includes("GOCSPX"), "it didn't turn on, or the secret came back");
    const idToken = (claims) =>
      `x.${Buffer.from(JSON.stringify({ iss: "https://accounts.google.com", aud: clientId, exp: Math.floor(Date.now() / 1000) + 300, email_verified: true, ...claims })).toString("base64url")}.sig`;
    const google = (claims) => async (_url, init) => {
      ok(String(init.body).includes("client_secret=GOCSPX-probe-secret-1"), "the code went to Google without the secret");
      return new Response(JSON.stringify({ id_token: idToken(claims) }), { status: 200 });
    };
    const got = await signInData.accountFromGoogle("code", BASE, google({ email: a.email.toUpperCase() }));
    ok(got.user?.id === a.id, `a matching verified address didn't sign in: ${JSON.stringify(got)}`);
    ok((await signInData.accountFromGoogle("code", BASE, google({ email: `nobody-${stamp}@probe.invalid` }))).failure === "no-account", "an unknown address got in");
    ok((await signInData.accountFromGoogle("code", BASE, google({ email: a.email, email_verified: false }))).failure === "unverified", "an unverified address got in");
    ok((await signInData.accountFromGoogle("code", BASE, google({ email: a.email, aud: "someone-else" }))).failure === "rejected", "another app's token got in");
    ok((await signInData.accountFromGoogle("code", BASE, async () => new Response("no", { status: 400 }))).failure === "rejected", "a refused code got in");
    ok(!(await db.user.findUnique({ where: { email: `nobody-${stamp}@probe.invalid` } })), "Google made an account");
    ok((await call("set_google_sign_in", a, { client_id: "", client_secret: "" })).on === false, "it didn't turn off");
    ok((await signInData.accountFromGoogle("code", BASE, google({ email: a.email }))).failure === "off", "Google signs in while off");

    // An emailed link goes from the owner's mailbox, works once, and says nothing for an unknown address.
    const hadBox = (await db.mailbox.count({ where: { userId: a.id } })) > 0;
    if (!hadBox)
      await call("set_mailbox", a, { host: "127.0.0.1", port: smtp.port, security: "none", username: "a@probe.invalid", from_email: `hiring-${stamp}@probe.invalid`, password: "right-password" });
    const before = smtp.received.length;
    await signInData.sendSignInLink(`nobody-${stamp}@probe.invalid`, BASE);
    ok(smtp.received.length === before, "an unknown address got mail");
    await signInData.sendSignInLink(a.email.toUpperCase(), BASE);
    ok(smtp.received.length === before + 1, "no sign-in mail went out");
    const token = smtp.received.at(-1).data.match(/\/login\/link\/([\w-]+)/)?.[1];
    ok(token, "the mail has no link");
    ok((await signInData.signInLinkUsable(token))?.email === a.email, "the link isn't usable");
    ok((await signInData.redeemSignInLink(token)).id === a.id, "the link signed in someone else");
    await refuses(signInData.redeemSignInLink(token), /expired or was already used/);
    ok(!(await signInData.signInLinkUsable(token)), "a spent link still shows as usable");
    if (!hadBox) await call("set_mailbox", a, { disconnect: true });
    await db.user.update({ where: { id: a.id }, data: { role: "MEMBER" } });
  });

  await check("deleting a workspace needs its name typed back and takes its teammates' accounts with it", async () => {
    const c = await person("gone");
    const mate = await db.user.create({ data: { email: `gone-mate-${stamp}@probe.invalid`, name: "Mate", passwordHash: "x" } });
    made.push(mate.id);
    await db.membership.create({ data: { workspaceId: c.id, userId: mate.id, role: "RECRUITER" } });
    await call("create_job", c, { title: "Doomed role" });
    const dry = await call("delete_workspace", c, { dry_run: true });
    ok(dry.deleted === false && dry.wouldDelete.jobs === 1 && dry.wouldDelete.teammates === 1 && dry.confirmWith === c.companyName, `dry run said ${JSON.stringify(dry)}`);
    ok(await db.user.findUnique({ where: { id: c.id } }), "the dry run deleted");
    await refuses(call("delete_workspace", c, { confirm: "something else" }), /type its name exactly/);
    ok((await rpcCall(mate, "delete_workspace", { dry_run: true })).error, "a recruiter can delete the workspace");
    const done = await call("delete_workspace", c, { confirm: c.companyName.toUpperCase() });
    ok(done.deleted === true && done.instanceEmpty === false, `it said ${JSON.stringify(done)}`);
    ok(!(await db.user.findUnique({ where: { id: c.id } })) && !(await db.user.findUnique({ where: { id: mate.id } })), "an account survived");
    ok((await db.job.count({ where: { userId: c.id } })) === 0, "a job survived");
    ok(await db.user.findUnique({ where: { id: a.id } }), "another workspace went with it");
  });

  // --- The hiring workflow -------------------------------------------------------
  let aApproval = null;
  await check("a pay range missing where the law asks for one is flagged, and an offer outside the job's band warns", async () => {
    const denver = await call("create_job", a, { title: "Pay Lint Probe", location: "Denver, CO", workplace: "onsite" });
    ok(/Colorado/.test((await call("get_job", a, { job_id: denver.id })).payWarning ?? ""), "no warning for a Denver job with no pay");
    const manila = await call("create_job", a, { title: "Pay Lint Probe PH", location: "Manila, Philippines", workplace: "onsite" });
    ok(!(await call("get_job", a, { job_id: manila.id })).payWarning, "a Manila job was warned");
    await call("update_job", a, { job_id: denver.id, salary_min: 4000, salary_max: 5000, salary_currency: "USD", salary_period: "month" });
    ok(!(await call("get_job", a, { job_id: denver.id })).payWarning, "a job with a range is still warned");
    const who = (await call("add_applicant", a, { job_id: denver.id, name: "Bea Band", email: `bea-${stamp}@probe.invalid` })).applicationId;
    const over = await call("record_offer", a, { application_id: who, pay_amount: 6000 });
    ok(over.warnings?.some((w) => /over the top/.test(w)), `no band warning: ${JSON.stringify(over.warnings)}`);
    const inside = await call("record_offer", a, { application_id: who, pay_amount: 4500 });
    ok(!inside.warnings?.length, "an offer inside the band warned");
    await jobsData.archiveJob(a.id, denver.id);
    await jobsData.archiveJob(a.id, manila.id);
  });

  await check("points add up from the answers, the talent-pool box is kept, and drop-off counts carry no one's identity", async () => {
    const pJob = await call("create_job", a, { title: "Points Probe Role", status: "OPEN" });
    await refuses(call("set_application_form", a, { job_id: pJob.id, questions: [{ id: "x", label: "Why?", type: "long_text", points: [{ answer: "Yes", points: 2 }] }] }), /points/);
    await call("set_application_form", a, {
      job_id: pJob.id,
      questions: [
        { id: "shopify", label: "Have you used Shopify?", type: "yes_no", points: [{ answer: "Yes", points: 3 }] },
        { id: "years", label: "Years in support", type: "number", points: [{ min: 2, points: 2 }, { min: 5, points: 3 }] },
        { id: "why", label: "Why this role?", type: "long_text" },
      ],
    });
    const pListing = await call("create_listing", a, { job_id: pJob.id, board: "careers", title: "Points Probe Role", body: "x" });
    await call("update_listing", a, { listing_id: pListing.id, status: "LIVE" });
    const pSlug = pListing.applyUrl.split("/").pop();
    const sendOne = (name, email, answers, poolConsent) => publicData.submitApplication(pSlug, { name, email, answers, telemetry: {}, recorded: false, durationMs: 0, poolConsent });
    const { recordFunnel } = await load("data/funnel.ts");
    await recordFunnel("apply", pSlug, ["open", "start", "q:shopify", "q:years", "q:nope"]);
    await recordFunnel("apply", pSlug, ["open", "start", "q:shopify"]);
    await recordFunnel("apply", pSlug, ["open"]);
    const yes = await sendOne("Pat Points", `pat-${stamp}@probe.invalid`, { shopify: "Yes", years: "6", why: "I like it." }, true);
    const no = await sendOne("Nia Nopool", `nia-${stamp}@probe.invalid`, { shopify: "No", years: "1", why: "Sure." }, false);
    const got = await call("get_application", a, { application_id: yes.applicationId });
    ok(got.points?.score === 3 + 3 && got.points?.max === 6, `points: ${JSON.stringify(got.points)}`);
    ok(got.poolConsent === true, "the box wasn't kept");
    ok((await call("get_application", a, { application_id: no.applicationId })).points?.score === 0, "no-points answers scored");
    const row = (await call("list_applications", a, { job_id: pJob.id })).applications.find((r) => r.id === yes.applicationId);
    ok(row?.points?.score === 6, `list row points: ${JSON.stringify(row?.points)}`);
    const formId = (await call("get_job", a, { job_id: pJob.id })).forms.find((f) => f.kind === "APPLICATION").id;
    const drop = (await call("get_form", a, { form_id: formId })).dropOff;
    ok(drop.opened === 3 && drop.started === 2 && drop.sent === 2, `drop-off: ${JSON.stringify(drop)}`);
    ok(drop.questions[0].reached === 2 && drop.questions[1].reached === 1 && drop.questions[1].lostBefore === 1, `per question: ${JSON.stringify(drop.questions)}`);
    ok(!(await db.formFunnel.findMany({ where: { formId } })).some((r) => r.event === "q:nope"), "an unknown question was counted");
    ok(Object.keys(await db.formFunnel.findFirst({ where: { formId } })).every((k) => ["id", "userId", "formId", "day", "event", "count"].includes(k)), "a funnel row holds more than a count");
    // Unticked: never offered from the pool again.
    for (const id of [yes.applicationId, no.applicationId]) {
      await call("set_tier", a, { application_id: id, tier: "A", reason: "probe" });
      await call("move_stage", a, { application_id: id, stage: "REJECTED" });
    }
    const later = await call("create_job", a, { title: "Points Probe Later", status: "OPEN" });
    const pool = (await call("talent_pool", a, { job_id: later.id })).people.map((p) => p.name);
    ok(pool.includes("Pat Points") && !pool.includes("Nia Nopool"), `pool: ${pool.join(", ")}`);
    await jobsData.archiveJob(a.id, pJob.id);
    await jobsData.archiveJob(a.id, later.id);
  });

  await check("a panel's verdicts stay hidden until everyone has filed, then debrief shows them side by side and records the call", async () => {
    await call("update_job", a, { job_id: job2.id, interview_kits: [{ round: 3, title: "Panel", questions: [{ question: "Tell us about a hard customer.", listen_for: "Specifics" }] }] });
    ok((await call("get_job", a, { job_id: job2.id })).kits[0].questions[0].listenFor === "Specifics", "the kit didn't save");
    // Everything already on app2 from the interviewer check gets its panel done first.
    for (const r of await db.interview.findMany({ where: { applicationId: app2 } })) await db.interview.update({ where: { id: r.id }, data: { status: "CANCELLED" } });
    // Fresh teammates: the ones above may have been changed or removed since.
    const iv = (await join("INTERVIEWER", { email: `iv2-${stamp}@probe.invalid` })).person;
    const hm = (await join("HIRING_MANAGER", { email: `hm2-${stamp}@probe.invalid`, job_ids: [job2.id] })).person;
    const round = await call("schedule_interview", a, { application_id: app2, title: "Blind panel", member_ids: [iv.id, hm.id] });
    ok(!(await rpcCall(iv, "record_scorecard", { interview_id: round.id, recommendation: "STRONG_NO", summary: "sealed-verdict-probe" })).error, "the interviewer's card was refused");
    const early = await rpcCall(hm, "debrief", { application_id: app2 });
    ok(!early.error && !early.data.ready && !/sealed-verdict-probe/.test(early.text), `the verdict showed early: ${early.text.slice(0, 200)}`);
    ok(early.data.waitingOn[0].waitingOn.includes("Probe HIRING_MANAGER"), `waiting on: ${JSON.stringify(early.data.waitingOn)}`);
    ok(!/sealed-verdict-probe/.test(JSON.stringify(await call("get_application", a, { application_id: app2 }))), "the owner saw a verdict before the panel filed");
    ok(!/sealed-verdict-probe/.test(JSON.stringify(await call("list_interviews", a, { job_id: job2.id }))), "list_interviews shows a sealed verdict");
    await refuses(call("debrief", a, { application_id: app2, call: "HIRE", reason: "Strong." }), /hasn't all filed/);
    const hmCard = await rpcCall(hm, "record_scorecard", { interview_id: round.id, recommendation: "YES", summary: "Warm and clear." });
    ok(!hmCard.error, `the hiring manager's card was refused: ${hmCard.error}`);
    ok((await rpcCall(hm, "record_scorecard", { interview_id: round.id, recommendation: "NO" })).error, "a second card from the same person went in");
    const open = await call("debrief", a, { application_id: app2 });
    const verdicts = open.rounds.find((r) => r.interviewId === round.id).verdicts.map((v) => v.recommendation).sort();
    ok(open.ready && verdicts.join() === "STRONG_NO,YES", `after filing: ${JSON.stringify(open.rounds)}`);
    await refuses(call("debrief", a, { application_id: app2, call: "HIRE" }), /reason/);
    const decided = await call("debrief", a, { application_id: app2, call: "NO_HIRE", reason: "The strong no on customer handling." });
    ok(decided.call?.call === "NO_HIRE", "the call wasn't recorded");
    ok((await call("get_application", a, { application_id: app2 })).debriefCall?.call === "NO_HIRE", "get_application doesn't show the call");
    ok((await rpcCall(iv, "debrief", { application_id: app2 })).error, "an interviewer reached debrief");
  });

  await check("a no-show is marked and the next round opens on a fresh booking link, sending nothing", async () => {
    const days = (n) => new Date(Date.now() + n * 86400_000).toISOString();
    const nJob = await call("create_job", a, { title: "No Show Probe", status: "OPEN" });
    const who = (await call("add_applicant", a, { job_id: nJob.id, name: "Ned Noshow", email: `ned-${stamp}@probe.invalid` })).applicationId;
    const first = await call("schedule_interview", a, { application_id: who, title: "Screen", format: "video", scheduled_at: days(1) });
    const sentBefore = smtp.received.length;
    const next = await call("schedule_interview", a, { interview_id: first.id, status: "NO_SHOW", offer_times: [days(3), days(4)] });
    ok(JSON.stringify(next).includes("/book/"), `no booking link: ${JSON.stringify(next).slice(0, 200)}`);
    const rows = await db.interview.findMany({ where: { applicationId: who }, orderBy: { round: "asc" } });
    ok(rows.length === 2 && rows[0].status === "NO_SHOW" && rows[1].title === "Screen" && rows[1].format === "video", `rounds: ${JSON.stringify(rows.map((r) => [r.round, r.status, r.title]))}`);
    await refuses(call("schedule_interview", a, { interview_id: rows[1].id, status: "NO_SHOW", offer_times: ["2020-01-01T10:00:00Z"] }));
    ok((await db.interview.count({ where: { applicationId: who } })) === 2, "a failed rebook left a round behind");
    ok(smtp.received.length === sentBefore, "a no-show sent mail");
    await jobsData.archiveJob(a.id, nJob.id);
  });

  await check("30, 60 and 90-day check-ins: only for hires, due from the start date, and counted by listing", async () => {
    const cJob = await call("create_job", a, { title: "Check In Probe", status: "OPEN" });
    const cListing = await call("create_listing", a, { job_id: cJob.id, board: "careers", title: "Check In Probe", body: "x" });
    await call("update_listing", a, { listing_id: cListing.id, status: "LIVE" });
    const cSlug = cListing.applyUrl.split("/").pop();
    const hire = (await publicData.submitApplication(cSlug, { name: "Cy Checkin", email: `cy-${stamp}@probe.invalid`, answers: {}, telemetry: {}, recorded: false, durationMs: 0 })).applicationId;
    await refuses(call("record_check_in", a, { application_id: hire, day: 30, outcome: "STAYING" }), /HIRED/);
    await call("move_stage", a, { application_id: hire, stage: "HIRED" });
    const start = new Date(Date.now() - 95 * 86400_000).toISOString().slice(0, 10);
    const o = await call("record_offer", a, { application_id: hire, pay_amount: 900, start_date: start });
    await call("record_offer", a, { offer_id: o.id, status: "ACCEPTED" });
    const brief = await call("daily_brief", a, {});
    const due = brief.checkInsDue?.items?.filter((x) => x.applicationId === hire) ?? [];
    ok(due.length === 1 && due[0].day === 90, `the brief's check-ins: ${JSON.stringify(due)}`);
    await refuses(call("record_check_in", a, { application_id: hire, day: 45, outcome: "STAYING" }), /30, 60 or 90/);
    await call("record_check_in", a, { application_id: hire, day: 90, outcome: "AT_RISK", note: "Unsure about hours." });
    const fixed = await call("record_check_in", a, { application_id: hire, day: 90, outcome: "STAYING", note: "Sorted." });
    ok(fixed.find((c) => c.day === 90).outcome === "STAYING" && (await db.checkIn.count({ where: { applicationId: hire } })) === 1, "the same day again didn't replace it");
    ok((await call("get_application", a, { application_id: hire })).checkIns.length === 3, "get_application doesn't list the three");
    const row = (await call("listing_report", a, { job_id: cJob.id })).listings.find((l) => l.listingId === cListing.id);
    ok(row?.retention?.hires === 1 && row.retention.stayed90 === 1, `retention: ${JSON.stringify(row?.retention)}`);
    const hm3 = (await join("HIRING_MANAGER", { email: `hm3-${stamp}@probe.invalid`, job_ids: [job2.id] })).person;
    const theirs = await rpcCall(hm3, "record_check_in", { application_id: hire, day: 30, outcome: "LEFT" });
    ok(theirs.error && !(await db.checkIn.findFirst({ where: { applicationId: hire, day: 30 } })), `a hiring manager recorded one on another job: ${theirs.text.slice(0, 120)}`);
    await jobsData.archiveJob(a.id, cJob.id);
  });

  await check("with sign-off on, a teammate's job, offer and plan line wait for the owner, and a yes applies them", async () => {
    ok((await rpc(rec, { jsonrpc: "2.0", id: 1, method: "tools/list" })).result.tools.every((t) => t.name !== "decide_approval"), "a recruiter sees decide_approval");
    const before = await rpcCall(rec, "create_job", { title: "Before Sign-off Probe", status: "OPEN" });
    ok(before.data.status === "OPEN" && !before.data.pendingApproval, "a job waited with sign-off off");
    await call("update_company", a, { approvals: true });
    const asked = await rpcCall(rec, "create_job", { title: "Sign-off Probe", status: "OPEN" });
    ok(!asked.error && asked.data.status === "DRAFT" && asked.data.pendingApproval?.id, `create_job: ${asked.text.slice(0, 200)}`);
    const again = await rpcCall(rec, "update_job", { job_id: asked.data.id, status: "OPEN" });
    ok(again.data.pendingApproval?.id === asked.data.pendingApproval.id, "asking twice made a second request");
    const mine = await call("create_job", a, { title: "Owner Needs No Sign-off", status: "OPEN" });
    ok(mine.status === "OPEN", "the owner's own job waited");
    const who = (await call("add_applicant", a, { job_id: mine.id, name: "Olu Offer", email: `olu-${stamp}@probe.invalid` })).applicationId;
    const offer = await rpcCall(rec, "record_offer", { application_id: who, pay_amount: 900, status: "EXTENDED" });
    ok(!offer.error && offer.data.pendingApproval, `the offer didn't wait: ${offer.text.slice(0, 200)}`);
    ok((await db.offer.findFirst({ where: { applicationId: who } })).status === "DRAFT", "the offer went out before sign-off");
    const planned = await rpcCall(rec, "hiring_plan", { lines: [{ title: "Support lead", quarter: "2027-Q2", budget: 2000, currency: "USD", period: "month" }] });
    ok(!planned.error && planned.data.waitingForApproval.length >= 3, `plan: ${planned.text.slice(0, 200)}`);
    const pending = await call("decide_approval", a, {});
    ok(pending.pending.length === 3, `pending: ${pending.pending.length}`);
    aApproval = asked.data.pendingApproval.id;
    ok((await rpcCall(rec, "decide_approval", { approval_id: aApproval, approve: true })).error, "a recruiter approved their own request");
    await call("decide_approval", a, { approval_id: aApproval, approve: true, reason: "Budget is there." });
    ok((await call("get_job", a, { job_id: asked.data.id })).status === "OPEN", "approving didn't open the job");
    await refuses(call("decide_approval", a, { approval_id: aApproval, approve: false }), /already/);
    const offerReq = pending.pending.find((p) => p.kind === "OFFER");
    await call("decide_approval", a, { approval_id: offerReq.id, approve: true });
    ok((await db.offer.findFirst({ where: { applicationId: who } })).status === "EXTENDED", "approving didn't extend the offer");
    const planReq = pending.pending.find((p) => p.kind === "PLAN");
    await call("decide_approval", a, { approval_id: planReq.id, approve: false, reason: "Next year." });
    const plan = await call("hiring_plan", a, {});
    const line = plan.lines.find((l) => l.title === "Support lead");
    ok(line.state === "DECLINED" && line.approval.reason === "Next year.", `the declined line: ${JSON.stringify(line)}`);
    // A planned line the owner signed off opens its job without asking again.
    const ownLine = (await call("hiring_plan", a, { lines: [{ title: "Ops analyst", quarter: "2027-Q1" }] })).lines.find((l) => l.title === "Ops analyst");
    ok(ownLine.state === "PLANNED", `the owner's line: ${ownLine.state}`);
    const fromPlan = await rpcCall(rec, "create_job", { title: "Ops analyst", status: "OPEN", plan_line_id: ownLine.id });
    ok(fromPlan.data.status === "OPEN" && !fromPlan.data.pendingApproval, "a signed-off plan line still waited");
    ok((await call("hiring_plan", a, {})).lines.find((l) => l.id === ownLine.id).state === "OPEN", "the line doesn't say its job is open");
    await refuses(call("create_job", b, { title: "x", plan_line_id: ownLine.id }));
    await call("hiring_plan", a, { lines: [{ id: ownLine.id, delete: true }] });
    ok((await call("get_job", a, { job_id: fromPlan.data.id })).id, "deleting a plan line took its job");
    await call("update_company", a, { approvals: false });
    for (const id of [before.data.id, asked.data.id, mine.id, fromPlan.data.id]) await jobsData.archiveJob(a.id, id);
  });

  await check("WhatsApp and SMS go only through the owner's own Twilio, only when sent, and the token never comes back", async () => {
    ok((await rpc(rec, { jsonrpc: "2.0", id: 1, method: "tools/list" })).result.tools.every((t) => t.name !== "set_text_messaging"), "a recruiter sees set_text_messaging");
    ok((await call("set_text_messaging", a, {})).connected === false, "texting is on by default");
    await refuses(call("set_text_messaging", a, { account_sid: "nope", auth_token: "x", whatsapp_from: "+14155550100" }), /account SID/);
    const sid = `AC${"0".repeat(32)}`;
    await refuses(call("set_text_messaging", a, { account_sid: sid, auth_token: "secret-token-probe" }), /at least one sender/);
    const tJob = await call("create_job", a, { title: "Texting Probe", status: "OPEN" });
    const who = (await call("add_applicant", a, { job_id: tJob.id, name: "Tia Text", email: `tia-${stamp}@probe.invalid`, phone: "+63 917 555 0100" })).applicationId;
    const draft = await call("save_message", a, { application_id: who, kind: "OTHER", channel: "whatsapp", body: "Hi Tia, are you free Thursday?" });
    await refuses(call("send_message", a, { message_id: draft.id }), /No Twilio account/);
    // Twilio itself, stood in for: the account check, then one message.
    const realFetch = globalThis.fetch;
    const posted = [];
    globalThis.fetch = async (url, init = {}) => {
      if (!String(url).startsWith("https://api.twilio.com/")) return realFetch(url, init);
      if (init.method === "POST") {
        posted.push(Object.fromEntries(new URLSearchParams(String(init.body))));
        return new Response(JSON.stringify({ sid: "SM1" }), { status: 201 });
      }
      return new Response(JSON.stringify({ sid }), { status: init.headers?.authorization?.includes(Buffer.from(`${sid}:secret-token-probe`).toString("base64")) ? 200 : 401 });
    };
    try {
      await refuses(call("set_text_messaging", a, { account_sid: sid, auth_token: "wrong", whatsapp_from: "+14155550100" }), /didn't accept/);
      const on = await call("set_text_messaging", a, { account_sid: sid, auth_token: "secret-token-probe", whatsapp_from: "+1 415 555 0100" });
      ok(on.connected && on.whatsappFrom === "+14155550100", `status: ${JSON.stringify(on)}`);
      ok(!JSON.stringify(on).includes("secret-token-probe") && !JSON.stringify(await call("set_text_messaging", a, {})).includes("secret-token-probe"), "the auth token came back");
      ok(!JSON.stringify(await transferData.exportWorkspace(a.id)).includes("secret-token-probe"), "the backup holds the auth token");
      ok(posted.length === 0, "connecting sent a message");
      await call("send_message", a, { message_id: draft.id });
      ok(posted.length === 1 && posted[0].To === "whatsapp:+639175550100" && posted[0].From === "whatsapp:+14155550100", `posted: ${JSON.stringify(posted)}`);
      ok((await db.message.findUnique({ where: { id: draft.id } })).status === "SENT", "the text isn't marked sent");
      await refuses(call("send_message", a, { message_id: draft.id }), /already sent/);
      const sms = await call("save_message", a, { application_id: who, kind: "OTHER", channel: "sms", body: "Hi" });
      await refuses(call("send_message", a, { message_id: sms.id }), /no SMS sender/);
      await refuses(call("save_message", a, { application_id: who, kind: "OTHER", channel: "sms", body: "x".repeat(1601) }), /1,600/);
    } finally {
      globalThis.fetch = realFetch;
    }
    ok((await call("set_text_messaging", a, { account_sid: "" })).connected === false, "disconnecting left it on");
    await jobsData.archiveJob(a.id, tJob.id);
  });

  await check("every tool has a case in this probe", async () => {
    const missing = TOOLS.map((t) => t.name).filter((n) => !called.has(n));
    ok(!missing.length, `no case for ${missing.join(", ")}`);
  });

  // --- Tenant isolation -------------------------------------------------------
  // B holds a connection of their own and passes A's ids. Every one must fail.
  // Each call is one the owner could make with the same arguments, so a
  // refusal here is the workspace boundary and not a validation error.
  const upload = await db.upload.findFirst({ where: { userId: a.id } });
  const interview = await db.interview.findFirst({ where: { userId: a.id } });
  const offer = await db.offer.findFirst({ where: { userId: a.id } });
  const message = await db.message.findFirst({ where: { userId: a.id } });
  const ids = { job_id: job.id, listing_id: listing.id, form_id: form.formId, application_id: app, upload_id: upload.id, interview_id: interview.id };
  const crossings = [
    ["get_job", { job_id: ids.job_id }],
    ["update_job", { job_id: ids.job_id, title: "Taken" }],
    ["create_listing", { job_id: ids.job_id, board: "linkedin", title: "Taken", body: "x" }],
    ["get_listing", { listing_id: ids.listing_id }],
    ["update_listing", { listing_id: ids.listing_id, status: "PAUSED" }],
    ["listing_report", { job_id: ids.job_id }],
    ["set_application_form", { job_id: ids.job_id, questions: [] }],
    ["create_screening_form", { job_id: ids.job_id, questions: [{ id: "q", label: "Why?", type: "short_text" }] }],
    ["update_form", { form_id: ids.form_id, questions: [] }],
    ["get_form", { form_id: ids.form_id }],
    ["get_screening_link", { application_id: ids.application_id, form_id: screeningId }],
    ["get_application", { application_id: ids.application_id }],
    ["rank_applicants", { job_id: ids.job_id, rankings: [{ application_id: ids.application_id, tier: "C", reason: "Nothing in the application speaks to running an inbox." }] }],
    ["set_tier", { application_id: ids.application_id, tier: "C" }],
    ["set_tier", { application_ids: [ids.application_id], tier: "C" }],
    ["archive_applications", { application_ids: [ids.application_id] }],
    ["read_upload", { upload_id: ids.upload_id }],
    ["add_applicant", { job_id: ids.job_id, name: "Spy", email: "spy@probe.invalid" }],
    ["import_applicants", { job_id: ids.job_id, csv: "Name,Email\nSpy,spy@probe.invalid\n", dry_run: false }],
    ["schedule_interview", { application_id: ids.application_id, title: "x" }],
    ["schedule_interview", { interview_id: ids.interview_id, title: "Taken" }],
    ["record_scorecard", { interview_id: ids.interview_id, interviewer: "Spy", recommendation: "NO" }],
    ["get_scorecard_link", { interview_id: ids.interview_id, interviewer: "Spy" }],
    ["record_offer", { application_id: ids.application_id, title: "x" }],
    ["record_offer", { offer_id: offer.id, status: "WITHDRAWN" }],
    ["move_stage", { application_id: ids.application_id, stage: "REJECTED" }],
    ["move_stage", { application_ids: [ids.application_id], stage: "REJECTED" }],
    ["draft_messages", { application_ids: [ids.application_id], kind: "OTHER", body: "x", dry_run: false }],
    ["draft_messages", { application_ids: [ids.application_id], template_id: templateId, dry_run: false }],
    ["send_message", { message_ids: [sendable] }],
    ["save_message_template", { template_id: templateId, body: "x" }],
    ["save_message_template", { template_id: templateId, delete: true }],
    ["add_note", { application_id: ids.application_id, body: "x" }],
    ["snooze_applicants", { application_id: ids.application_id, until: null }],
    ["debrief", { application_id: ids.application_id }],
    ["debrief", { application_id: ids.application_id, call: "HIRE", reason: "Taken" }],
    ["record_check_in", { application_id: ids.application_id, day: 30, outcome: "LEFT" }],
    ["decide_approval", { approval_id: aApproval ?? "none", approve: false }],
    ["hiring_plan", { lines: [{ id: (await db.planLine.findFirst({ where: { userId: a.id } }))?.id ?? "none", status: "DROPPED" }] }],
    ["update_job", { job_id: ids.job_id, interview_kits: [] }],
    ["prep_message", { application_id: ids.application_id, kind: "REJECTION" }],
    ["save_message", { application_id: ids.application_id, kind: "OTHER", body: "x" }],
    ["save_message", { message_id: message.id, status: "SENT" }],
    ["send_message", { message_id: sendable }],
    ["export_applicant_data", { application_id: ids.application_id }],
    ["delete_applicant_data", { application_id: ids.application_id }],
    ["save_probes", { application_id: ids.application_id, probes: [] }],
    ["request_reference", { application_id: ids.application_id, name: "Spy" }],
    ["close_out_job", { job_id: ids.job_id, dry_run: true }],
    ["share_applicant", { application_id: ids.application_id, shared: true }],
    ["update_teammate", { teammate_id: rec.id, role: "INTERVIEWER" }],
    ["update_teammate", { teammate_id: rec.id, remove: true }],
  ];
  for (const [name, args] of crossings) {
    await check(`${name} refuses another workspace's ${Object.keys(args)[0]}`, () => refuses(call(name, b, args)));
  }
  await check("another workspace's lists come back empty", async () => {
    ok((await call("list_jobs", b, {})).length === 0, "list_jobs shows A's job");
    ok((await call("list_applications", b, { job_id: job.id })).applications.length === 0, "list_applications shows A's applicants");
    ok((await call("list_interviews", b, {})).length === 0, "list_interviews shows A's rounds");
  });

  // --- Archiving ---------------------------------------------------------------
  await check("an archived application drops out of every read", async () => {
    await appsData.archiveApplication(a.id, failing.applicationId);
    ok(!(await call("list_applications", a, { job_id: job.id })).applications.some((r) => r.id === failing.applicationId), "list_applications shows it");
    await refuses(call("get_application", a, { application_id: failing.applicationId }));
    const report = JSON.stringify(await call("listing_report", a, { job_id: job.id }));
    ok(!report.includes(failing.applicationId), "listing_report names it");
  });
  await check("an archived job drops out of every read and closes its apply page", async () => {
    await jobsData.archiveJob(a.id, job.id);
    ok(!(await call("list_jobs", a, {})).some((j) => j.id === job.id), "list_jobs shows it");
    await refuses(call("get_job", a, { job_id: job.id }));
    ok(!(await call("list_applications", a, {})).applications.some((r) => r.jobId === job.id), "its applications still list");
    ok(!(await call("list_interviews", a, {})).some((i) => i.job.id === job.id), "its interviews still list");
    ok(!(await publicData.publicListing(slug)), "the apply page still opens");
    // Links whose pages 404 for an archived job refuse a post too.
    const ref = await db.reference.findFirst({ where: { userId: a.id, application: { jobId: job.id }, submittedAt: null } });
    ok(ref, "no open reference on the archived job to try");
    await refuses(publicData.submitReference(ref.token, { relationship: "Manager", strengths: "Clear.", rehire: "Yes" }), /isn't valid/);
    const booking = await db.interview.findFirst({ where: { userId: a.id, application: { jobId: job.id }, bookToken: { not: null }, scheduledAt: null } });
    ok(booking, "no open booking on the archived job to try");
    await refuses(publicData.bookSlot(booking.bookToken, booking.slots[0].toISOString()), /isn't valid/);
  });

  // --- The transport -------------------------------------------------------------
  await check("tools/list returns every tool, and prompts/get renders every prompt", async () => {
    const init = await rpc(a, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "probe", version: "1" } } });
    ok(init.result?.serverInfo, "initialize returned no serverInfo");
    const listed = await rpc(a, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    ok(listed.result.tools.length === TOOLS.length, `tools/list has ${listed.result.tools.length} of ${TOOLS.length}`);
    for (const p of PROMPTS) {
      const args = Object.fromEntries((p.arguments ?? []).map((x) => [x.name, "probe"]));
      const got = await rpc(a, { jsonrpc: "2.0", id: 3, method: "prompts/get", params: { name: p.name, arguments: args } });
      ok(got.result?.messages?.[0]?.content?.text, `prompt ${p.name} rendered nothing`);
    }
  });
  await check("a misnamed argument or a wrong value is the caller's to fix, never a server failure", async () => {
    const job = await call("create_job", a, { title: "Transport probe" });
    const errors = await db.errorEvent.count();
    const misnamed = await rpcCall(a, "get_job", { jobId: job.id });
    ok(!misnamed.error && misnamed.data?.id === job.id, `jobId wasn't read as job_id: ${misnamed.error}`);
    const wrongName = await rpcCall(a, "get_job", { id: job.id });
    ok(/did you mean job_id/.test(wrongName.error ?? ""), `a wrong argument name said: ${wrongName.error}`);
    const folded = await rpcCall(a, "list_applications", { job_id: job.id, stage: "Interview", compact: "true" });
    ok(!folded.error, `stage "Interview" was refused: ${folded.error}`);
    const wrong = await rpcCall(a, "list_jobs", { status: "LIVE" });
    ok(/status is one of DRAFT, OPEN, CLOSED/.test(wrong.error ?? ""), `a wrong enum said: ${wrong.error}`);
    ok(/Did you mean get_application/.test((await rpcCall(a, "get_applicant", {})).error ?? ""), "an unknown tool suggested nothing");
    ok((await db.errorEvent.count()) === errors, "a caller's mistake was logged as a server error");
    // A narrow role can't slip an id past its seat by spelling it differently.
    const hmTwin = await rpcCall(a, "move_stage", { applicationId: "nope", stage: "SCREEN" });
    ok(/No application|not found/i.test(hmTwin.error ?? ""), `a renamed id skipped the lookup: ${hmTwin.error}`);
  });
  await check("answers carry links to the screen they're about", async () => {
    const job = await call("create_job", a, { title: "Screens probe" });
    const got = await rpcCall(a, "get_job", { job_id: job.id });
    ok(got.data.screen === `${BASE}/jobs/${job.id}`, `get_job's screen is ${got.data.screen}`);
    const list = await rpcCall(a, "list_applications", { job_id: job.id, stage: "NEW" });
    ok(list.data.screen === `${BASE}/applications?job=${job.id}&stage=NEW`, `list_applications' screen is ${list.data.screen}`);
    ok(list.data.applications.every((r) => r.screen === `${BASE}/applications/${r.id}`), "an applicant row has no screen");
    ok((await rpcCall(a, "set_mailbox", {})).data.screen === `${BASE}/settings?tab=mailbox`, "set_mailbox has no screen");
    const interviews = (await rpcCall(a, "list_interviews", {})).data.items;
    ok(interviews.every((i) => i.screen === `${BASE}/applications/${i.applicationId}`), "an interview row has no screen");
  });
  await check("the hot filters use an index (EXPLAIN with sequential scans discouraged)", async () => {
    // On a probe-sized table Postgres scans anyway, so this turns seq scans off
    // for the transaction: if a plan still has no index, the index doesn't exist.
    const plans = [
      ["applied this week", `SELECT id FROM "Application" WHERE "userId" = $1 AND "createdAt" >= now() - interval '7 days'`, [a.id]],
      ["also applied to", `SELECT id FROM "Application" WHERE "candidateId" = $1`, ["x"]],
      ["unsent drafts", `SELECT id FROM "Message" WHERE "userId" = $1 AND status = 'DRAFT'`, [a.id]],
      ["retention sweep", `SELECT id FROM "Job" WHERE "closedAt" <= now()`, []],
      ["duplicate email", `SELECT id FROM "Candidate" WHERE "userId" = $1 AND email = $2`, [a.id, "x@probe.invalid"]],
    ];
    for (const [name, sql, params] of plans) {
      const rows = await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL enable_seqscan = off");
        return tx.$queryRawUnsafe(`EXPLAIN ${sql}`, ...params);
      });
      const plan = rows.map((r) => r["QUERY PLAN"]).join("\n");
      ok(/Index|Bitmap/.test(plan), `${name} has no index:\n${plan}`);
    }
  });

  await check("Recent from Claude records a change made over MCP and not a read", async () => {
    const { recentToolCalls } = await load("data/activity.ts");
    const fresh = await call("create_job", a, { title: "Probe activity role" });
    await db.toolCall.deleteMany({ where: { userId: a.id } });
    await rpcCall(a, "get_job", { job_id: fresh.id });
    const changed = await rpcCall(a, "update_job", { job_id: fresh.id, team: "Operations" });
    ok(!changed.error, changed.error);
    await new Promise((r) => setTimeout(r, 300)); // the handler records without waiting
    const rows = await recentToolCalls(a.id);
    ok(rows.length === 1 && rows[0].tool === "update_job" && rows[0].ok && rows[0].jobId === fresh.id, `expected one update_job row, got ${JSON.stringify(rows)}`);
    ok((await recentToolCalls(b.id)).every((r) => r.jobId !== fresh.id), "another workspace sees the call");
  });

  await check("two-factor sign-in: a code once, recovery codes once, the owner's rule, and nothing over MCP", async () => {
    const { person: tf } = await join("RECRUITER", { email: `tf-${stamp}@probe.invalid` });
    const now = Date.now();
    const { secret } = await twoFactorData.beginTwoFactor(tf.id);
    await refuses(twoFactorData.confirmTwoFactor(tf.id, "000000", now), /doesn't match/);
    const { recoveryCodes } = await twoFactorData.confirmTwoFactor(tf.id, totp.codeAt(secret, totp.stepAt(now)), now);
    ok(recoveryCodes.length === 10, "no recovery codes");
    const stored = await db.user.findUnique({ where: { id: tf.id } });
    ok(!stored.recoveryCodes.includes(recoveryCodes[0]) && stored.recoveryCodes.length === 10, "recovery codes are stored as they are");
    // Sign in: the same step that confirmed it doesn't work again; the next one does, once.
    let c = await twoFactorData.startChallenge(tf.id);
    await refuses(twoFactorData.finishChallenge(c.token, totp.codeAt(secret, totp.stepAt(now)), now), /doesn't match/);
    const later = now + 30_000;
    const next = totp.codeAt(secret, totp.stepAt(later));
    ok((await twoFactorData.finishChallenge(c.token, next, later)).personId === tf.id, "the next code doesn't sign in");
    await refuses(twoFactorData.finishChallenge(c.token, next, later), /expired/);
    c = await twoFactorData.startChallenge(tf.id);
    await refuses(twoFactorData.finishChallenge(c.token, next, later), /doesn't match/);
    // A recovery code, typed in capitals, works once.
    const r = await twoFactorData.finishChallenge(c.token, recoveryCodes[0].toUpperCase(), later);
    ok(r.usedRecoveryCode && r.recoveryCodesLeft === 9, "the recovery code didn't sign in");
    c = await twoFactorData.startChallenge(tf.id);
    await refuses(twoFactorData.finishChallenge(c.token, recoveryCodes[0], later), /doesn't match/);
    // Five wrong codes end a challenge.
    for (let i = 0; i < 4; i++) await refuses(twoFactorData.finishChallenge(c.token, "111111", later), /doesn't match/);
    ok(!(await twoFactorData.challengeOpen(c.token)), "five wrong codes leave the challenge open");
    // A fresh challenge costs only the password, so the codes are also counted per account: after
    // fifteen in an hour (nine so far), even the right code is refused until the hour is out.
    c = await twoFactorData.startChallenge(tf.id);
    for (let i = 0; i < 5; i++) await refuses(twoFactorData.finishChallenge(c.token, "111111", later), /doesn't match/);
    c = await twoFactorData.startChallenge(tf.id);
    await refuses(twoFactorData.finishChallenge(c.token, "111111", later), /doesn't match/);
    const after = later + 60_000;
    await refuses(twoFactorData.finishChallenge(c.token, totp.codeAt(secret, totp.stepAt(after)), after), /Too many codes/);
    ok(!(await twoFactorData.challengeOpen(c.token)), "a challenge stays open past the account's limit");
    // The owner's rule: only with their own on; then MCP refuses a teammate without it.
    await refuses(twoFactorData.setRequireTwoFactor(a.id, true), /your own account first/);
    await db.user.update({ where: { id: a.id }, data: { totpEnabledAt: new Date(), totpSecret: totp.newSecret() } });
    await twoFactorData.setRequireTwoFactor(a.id, true);
    const { person: bare } = await join("RECRUITER", { email: `bare-${stamp}@probe.invalid` });
    ok(await twoFactorData.mustSetUp(bare), "a teammate without it isn't sent to set it up");
    ok(!(await twoFactorData.mustSetUp(await db.user.findUnique({ where: { id: tf.id } }))), "a teammate with it is sent to set it up");
    const refused = await rpcCall(bare, "list_jobs", {});
    ok(/requires two-factor/.test(refused.error ?? ""), `MCP lets a teammate without it in: ${refused.text.slice(0, 120)}`);
    ok(!(await rpcCall(await db.user.findUnique({ where: { id: tf.id } }), "list_jobs", {})).error, "MCP refuses a teammate with it");
    ok((await call("list_team", a, {})).members.find((m) => m.id === tf.id)?.twoFactor === true, "list_team doesn't say who has it");
    await refuses(twoFactorData.disableTwoFactor(tf.id, "a-long-password"), /requires two-factor/);
    // Clearing a teammate's: only in the owner's own workspace, and it signs them out.
    await refuses(twoFactorData.resetTeammateTwoFactor(b.id, tf.id), /No teammate/);
    await twoFactorData.resetTeammateTwoFactor(a.id, tf.id);
    ok(!(await db.user.findUnique({ where: { id: tf.id } })).totpEnabledAt, "the reset didn't clear it");
    await twoFactorData.setRequireTwoFactor(a.id, false);
    await refuses(twoFactorData.disableTwoFactor(a.id, "wrong"), /isn't your password/);
    await db.user.update({ where: { id: a.id }, data: { totpEnabledAt: null, totpSecret: null } });
    ok(!TOOLS.some((t) => /two.?factor|totp/i.test(t.name)), "a tool changes two-factor sign-in");
  });

  await check("changing the email or password asks for the current one, and an emailed link needs a saved public address", async () => {
    const { person: who } = await join("RECRUITER", { email: `acct-${stamp}@probe.invalid` });
    const moved = `acct-moved-${stamp}@probe.invalid`;
    await refuses(usersData.updateAccount(who.id, { email: moved }), /current password/);
    await refuses(usersData.updateAccount(who.id, { password: "another-long-password", currentPassword: "wrong" }), /current password/);
    ok((await usersData.updateAccount(who.id, { name: "Probe Renamed", email: who.email })).name === "Probe Renamed", "a name change, or the same email, asked for the password");
    ok((await usersData.updateAccount(who.id, { email: moved, currentPassword: "a-long-password" })).email === moved, "the right password didn't change the email");
    await usersData.updateAccount(who.id, { password: "another-long-password", currentPassword: "a-long-password" });
    ok(await usersData.userByLogin(moved, "another-long-password"), "the new password doesn't sign in");
    ok(!(await usersData.userByLogin(`nobody-${stamp}@probe.invalid`, "another-long-password")), "an unknown address signed in");
    // Without a public address there's no trusted base for the link, so nothing is mailed.
    const before = smtp.received.length;
    await signInData.sendSignInLink(moved, null);
    ok(smtp.received.length === before, "a sign-in link went out without a saved public address");
  });

  await check("addresses someone else names (a client's metadata document) are fetched only from the public internet, and public posts are read only so far", async () => {
    const doc = "https://client.example.com/oauth.json";
    let address = "10.0.0.5";
    const asked = [];
    const stop = fakePublicNet(() => address, (r) => asked.push(r.url), () => JSON.stringify({ client_id: doc, client_name: "Probe Client", redirect_uris: ["https://client.example.com/cb"] }));
    try {
      await refuses(oauthData.resolveClient(doc), /metadata document/);
      await refuses(oauthData.resolveClient("https://metadata.google.internal/x"), /named public host/);
      ok(asked.length === 0, `a private address was asked: ${asked.join()}`);
      address = "93.184.216.34";
      const client = await oauthData.resolveClient(doc);
      ok(client.name === "Probe Client" && asked.length === 1, `a public metadata document wasn't read: ${JSON.stringify(client)}`);
    } finally {
      stop();
    }
    const post = (body, headers = {}) => new Request("http://local/x", { method: "POST", body, headers });
    ok((await bodyLib.readCapped(post("x".repeat(100)), 50)) === null, "a body past the cap was read");
    ok((await bodyLib.readCapped(post("hello"), 50)) === "hello", "a small body didn't come back");
    ok((await bodyLib.readCapped(post("hi", { "content-length": "999999" }), 50)) === null, "a declared length past the cap was read");
  });

  await check("a tool error comes back as a tool result, not a crash", async () => {
    const got = await rpc(b, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_job", arguments: { job_id: job.id } } });
    ok(got.result?.isError === true, `expected isError, got ${JSON.stringify(got).slice(0, 200)}`);
  });
} catch (error) {
  failures.push(`setup: ${error instanceof Error ? error.stack : String(error)}`);
} finally {
  await db.rateHit.deleteMany({});
  await db.errorEvent.deleteMany({ where: { where: { startsWith: "probe-" } } });
  await db.setting.deleteMany({ where: { key: { in: ["instance.publicUrl"] } } });
  await db.setting.deleteMany({ where: { key: { startsWith: "turnstile." } } });
  await db.setting.deleteMany({ where: { key: { startsWith: "google." } } });
  await db.user.deleteMany({ where: { id: { in: made } } });
  await db.$disconnect();
  smtp.server.close();
}

for (const f of failures) console.error(`FAIL ${f}`);
console.log(`${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
