/**
 * The paths only a browser can show, run in one: the provenance recorder lives
 * in the page, so the probe can't see whether typing is recorded as typed and
 * a paste as pasted. Ported in spirit from the probe: it drives a real
 * production build against a database named *probe*.
 *
 *   npm run build
 *   DATABASE_URL=postgresql://…/recruited_probe npm run browser
 *
 * It starts `next start` itself on a spare port and reads the setup code from
 * its output, so it needs an instance with nobody on it: run it on a fresh
 * probe database, or after `npm run probe`, which deletes what it made.
 *
 * What it checks:
 *   - a fresh instance sends you to /setup; a wrong code keeps what you typed;
 *     the right code makes the owner and signs them in;
 *   - an answer typed on the public apply page is recorded as TYPED, and one
 *     pasted is recorded as PASTED, with the pasted share;
 *   - a second application from the same email is refused;
 *   - sign-in works; a search narrows Applicants, and J and K walk from one applicant to
 *     the next; a tier click and a stage move on the decision bar both undo; every
 *     Settings tab renders without a console error; a template drafts a message;
 *   - a missing job, applicant or public link answers 404 with its own page,
 *     and a click shows the next page's skeleton while it loads;
 *   - without Claude, a role made with pay gets a form from the editor and a listing
 *     from the dialog, and its apply page shows both; a role starts from a starter;
 *     Jobs shows the report;
 *   - Cmd+K opens a job or an applicant from what's typed, and the theme sticks;
 *   - Applicants filters, comes back to the last filter, and saves a filter as a view;
 *   - the bulk bar's tier and archive undo, and an applicant's page answers 2 and ?;
 *   - every screen and public page passes axe at WCAG 2.2 AA in light and dark,
 *     the form-heavy ones show a focus ring at every Tab stop, and none of them
 *     scrolls sideways at 320px;
 *   - one-click Connect Claude: /api/mcp answers 401 with its discovery pointer, a
 *     client registers, the person signs in and allows it, the code becomes tokens
 *     that work as a bearer and not in a URL, answers carry a screen link, a refresh
 *     replaces both tokens, and Disconnect in Settings ends it.
 *
 * Everything it makes is deleted in `finally`.
 */
import { spawn } from "node:child_process";
import { createJiti } from "jiti";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbName = new URL(process.env.DATABASE_URL ?? "postgresql://x/none").pathname.slice(1);
if (!dbName.includes("probe")) {
  console.error(`Refusing to run against "${dbName}": the browser tests only touch a database whose name contains "probe".`);
  process.exit(2);
}

const jiti = createJiti(import.meta.url, { alias: { "@": path.join(root, "src") }, interopDefault: true });
const load = (file) => jiti.import(path.join(root, "src/lib", file));
const { db } = await load("db.ts");
const jobsData = await load("data/jobs.ts");
const formsData = await load("data/forms.ts");
const listingsData = await load("data/listings.ts");
const totp = await load("totp.ts");

const PORT = Number(process.env.BROWSER_PORT ?? 3210);
const BASE = `http://127.0.0.1:${PORT}`;
const stamp = Date.now().toString(36);
const email = `browser-${stamp}@probe.invalid`;
const password = "a-long-browser-password";

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}: ${e?.message ?? e}`);
    // Where every open page was when it failed, and what it said: a failure in CI is otherwise a timeout and nothing else.
    for (const ctx of globalThis.__browser?.contexts() ?? [])
      for (const pg of ctx.pages()) {
        const h1 = await pg.textContent("h1", { timeout: 1000 }).catch(() => null);
        console.log(`     open page: ${pg.url()} (h1: ${h1?.trim() ?? "none"})`);
      }
  }
}
function ok(cond, message) {
  if (!cond) throw new Error(message);
}

if ((await db.user.count()) > 0) {
  console.error("This database already has accounts, so /setup can't be tested. Use a fresh probe database, or run `npm run probe` first, which cleans up after itself.");
  process.exit(2);
}

// --- The server ------------------------------------------------------------
let output = "";
const server = spawn("npx", ["next", "start", "-p", String(PORT)], {
  cwd: root,
  env: { ...process.env, NODE_ENV: "production" },
  stdio: ["ignore", "pipe", "pipe"],
  // Its own process group, so stopping it stops next-server under npx too.
  detached: true,
});
const stop = () => {
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {}
};
process.on("exit", stop);
server.stdout.on("data", (d) => (output += d));
server.stderr.on("data", (d) => (output += d));
const code = await new Promise((resolve, reject) => {
  const started = Date.now();
  const tick = setInterval(() => {
    const m = /setup code: (\S+)/.exec(output);
    if (m) {
      clearInterval(tick);
      resolve(m[1]);
    } else if (Date.now() - started > 60_000) {
      clearInterval(tick);
      stop();
      reject(new Error(`the server printed no setup code in 60 s:\n${output}`));
    }
  }, 200);
});

const browser = await chromium.launch();
globalThis.__browser = browser;
const errors = [];
let owner = null;

try {
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`${page.url()}: ${m.text()}`);
  });

  await check("a fresh instance opens /setup, keeps the form on a wrong code, and signs the owner in on the right one", async () => {
    await page.goto(`${BASE}/`);
    ok(page.url().endsWith("/setup"), `/ went to ${page.url()}, not /setup`);
    await page.fill("input[name=code]", "zzzz-zzzz");
    await page.fill("input[name=name]", "Browser Owner");
    await page.fill("input[name=email]", email);
    await page.fill("input[name=password]", password);
    await page.fill("input[name=companyName]", "Browser Co");
    await page.uncheck("input[name=sample]");
    await page.click("button:has-text('Create my account')");
    await page.getByText("That setup code doesn't match").waitFor();
    ok((await page.inputValue("input[name=email]")) === email, "a wrong code wiped the form");
    await page.fill("input[name=code]", code.toUpperCase());
    await page.click("button:has-text('Create my account')");
    await page.waitForURL("**/start");
    owner = await db.user.findUnique({ where: { email } });
    ok(owner?.role === "OWNER" && owner.companyName === "Browser Co", "setup didn't make the owner with their company");
    await page.goto(`${BASE}/setup`);
    ok(page.url().endsWith("/login") || page.url().endsWith("/jobs"), "/setup still opens after setup");
  });
  if (!owner) throw new Error("setup failed; nothing else can run");

  await check("the setup wizard ends on a live apply link, with pay and hours on the page and nothing to be set", async () => {
    await page.goto(`${BASE}/start`);
    await page.getByText("What's your company called?").waitFor();
    await page.click("button:has-text('Next')");
    await page.click("button[role=radio]:has-text('Bookkeeper')");
    await page.fill("input[value='Bookkeeper']", "Part-time bookkeeper");
    await page.click("button:has-text('Next')");
    await page.fill("input[aria-label='Pay from']", "700");
    await page.fill("input[aria-label='Pay to']", "900");
    await page.fill("input[placeholder^='e.g. 40 a week']", "20 a week");
    await page.click("button:has-text('Next')");
    await page.uncheck("label:has-text('Upwork') input");
    await page.click("button:has-text('Go live')");
    await page.getByText("is taking applications").waitFor();
    const link = await page.locator("code").first().textContent();
    ok(/\/apply\/[\w-]+$/.test(link ?? ""), `the wizard showed ${link}`);
    const job = await db.job.findFirst({ where: { userId: owner.id, title: "Part-time bookkeeper" }, include: { listings: true } });
    ok(job?.status === "OPEN" && job.salaryMin === 700, "the wizard's job isn't open with its pay");
    ok(job.listings.some((l) => l.board === "careers" && l.status === "LIVE") && !job.listings.some((l) => l.board === "upwork"), `listings: ${job.listings.map((l) => `${l.board}:${l.status}`)}`);
    ok(!job.description.includes("To be set") && job.description.includes("Hours: 20 a week."), "the description still says to be set");
    await page.goto(link);
    await page.getByText("Part-time bookkeeper").first().waitFor();
    await db.job.delete({ where: { id: job.id } });
    await page.goto(`${BASE}/jobs`);
  });

  // A job with an apply form and a live listing, made the way Claude makes them.
  const job = await jobsData.createJob(owner.id, { title: "Support specialist", description: "Answer customers.", status: "OPEN" });
  await formsData.setApplicationForm(owner.id, job.id, [{ id: "why", label: "Why this role?", type: "long_text", required: true }]);
  const listing = await listingsData.createListing(owner.id, { jobId: job.id, board: "careers", title: "Support specialist", body: "Answer customers.", status: "LIVE" });
  const apply = `${BASE}/apply/${listing.slug}`;
  const typed = "I have run a support inbox for three years and I like writing clear replies.";
  const pasted = "Customer support is where a company keeps its promises. I have answered thousands of tickets across chat and email for a software company.";

  async function applyAs(p, name, mail, answer, how) {
    await p.goto(apply);
    await p.fill("input[name=name]", name);
    await p.fill("input[name=email]", mail);
    const field = p.locator("textarea[name=why]");
    await field.click();
    if (how === "type") {
      await field.pressSequentially(answer, { delay: 15 });
    } else {
      await p.evaluate((text) => navigator.clipboard.writeText(text), answer);
      await p.keyboard.press("ControlOrMeta+V");
    }
    await p.click("button:has-text('Send application')");
  }

  await check("an answer typed on the apply page is recorded as TYPED", async () => {
    const p = await context.newPage();
    await applyAs(p, "Tina Typed", `typed-${stamp}@probe.invalid`, typed, "type");
    await p.getByText("Your application is in.").waitFor();
    const a = await db.answer.findFirst({ where: { userId: owner.id, value: typed } });
    ok(a, "the typed answer wasn't saved");
    ok(a.origin === "TYPED", `a typed answer was recorded as ${a.origin}`);
    await p.close();
  });

  await check("an answer pasted on the apply page is recorded as PASTED, with its share", async () => {
    const p = await context.newPage();
    await applyAs(p, "Pat Pasted", `pasted-${stamp}@probe.invalid`, pasted, "paste");
    await p.getByText("Your application is in.").waitFor();
    const a = await db.answer.findFirst({ where: { userId: owner.id, value: pasted } });
    ok(a, "the pasted answer wasn't saved");
    ok(a.origin === "PASTED", `a pasted answer was recorded as ${a.origin}`);
    ok(a.pastedShare > 0.9, `the pasted share is ${a.pastedShare}`);
    await p.close();
  });

  await check("a refresh keeps a half-written application on the device, and the answer still counts as typed", async () => {
    const p = await context.newPage();
    const text = "I kept a refund queue under a day for two years.";
    await p.goto(apply);
    await p.fill("input[name=name]", "Rhea Refresh");
    await p.fill("input[name=email]", `refresh-${stamp}@probe.invalid`);
    await p.locator("textarea[name=why]").click();
    await p.locator("textarea[name=why]").pressSequentially(text, { delay: 15 });
    await p.getByText("Saved on this device.").waitFor();
    await p.reload();
    await p.getByText("Picked up where you left off").waitFor();
    ok((await p.inputValue("textarea[name=why]")) === text, "the answer didn't come back after a refresh");
    ok((await p.inputValue("input[name=email]")) === `refresh-${stamp}@probe.invalid`, "the email didn't come back");
    await p.click("button:has-text('Send application')");
    await p.getByText("Your application is in.").waitFor();
    const a = await db.answer.findFirst({ where: { userId: owner.id, value: text } });
    ok(a?.origin === "TYPED", `a restored typed answer was recorded as ${a?.origin}`);
    ok((await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("recruited:draft:")).length)) === 0, "the draft outlived the send");
    await p.close();
  });

  await check("a second application from the same email is refused", async () => {
    const p = await context.newPage();
    await applyAs(p, "Tina Again", `typed-${stamp}@probe.invalid`, "Again.", "type");
    await p.getByText(/already applied/i).waitFor({ timeout: 10_000 });
    ok((await db.application.count({ where: { userId: owner.id } })) === 3, "a second application from one email went in");
    await p.close();
  });

  await check("sign-in works, Applicants search narrows the list, J and K walk it, the decision bar's tier and stage undo, every Settings tab renders, and a new connection URL fills in the client recipes", async () => {
    const fresh = await browser.newContext();
    const p = await fresh.newPage();
    p.on("console", (m) => {
      if (m.type() === "error") errors.push(`${p.url()}: ${m.text()}`);
    });
    await p.goto(`${BASE}/login`);
    await p.fill("input[name=email]", email);
    await p.fill("input[name=password]", password);
    await p.click("button:has-text('Sign in')");
    await p.waitForURL("**/jobs");
    await p.goto(`${BASE}/applications?q=${encodeURIComponent(`pasted-${stamp}`)}`);
    ok((await p.locator("a[href^='/applications/']").count()) === 1, "a search by email doesn't narrow Applicants to one");
    // Applicants comes back to the last filter until Clear forgets it.
    await p.goto(`${BASE}/applications`);
    await p.waitForURL(/[?&]q=/);
    ok((await p.locator("a[href^='/applications/']").count()) === 1, "Applicants didn't come back to the last search");
    await p.getByRole("button", { name: "Clear" }).click();
    await p.waitForURL(/all=1/);
    await p.goto(`${BASE}/applications`);
    await p.waitForLoadState("networkidle");
    ok(!/[?&]q=/.test(p.url()), "Clear didn't forget the last search");
    await p.locator("a[href^='/applications/']").first().click();
    await p.getByText(/^1 of 3$/).waitFor();
    // "1 of 3" is in the server's HTML, before the page's key handler exists; on a slow runner a J
    // pressed then went nowhere. Wait for the page to settle so the keystroke reaches the handler.
    await p.waitForLoadState("networkidle");
    const first = p.url();
    await p.keyboard.press("j");
    await p.getByText(/^2 of 3$/).waitFor();
    ok(p.url() !== first, "J didn't move to the next applicant");
    await p.keyboard.press("k");
    await p.getByText(/^1 of 3$/).waitFor();
    const appId = p.url().split("/applications/")[1].split("?")[0];
    const tierBefore = (await db.application.findUnique({ where: { id: appId } })).tier;
    await p.locator("[aria-label=Tier] button", { hasText: "C" }).first().click();
    await p.getByRole("button", { name: "Undo" }).waitFor();
    ok((await db.application.findUnique({ where: { id: appId } })).tier === (tierBefore === "C" ? null : "C"), "the decision bar didn't set the tier");
    await p.getByRole("button", { name: "Undo" }).click();
    await p.getByRole("button", { name: "Undo" }).waitFor({ state: "detached" });
    ok((await db.application.findUnique({ where: { id: appId } })).tier === tierBefore, "Undo didn't put the tier back");
    const stageBefore = (await db.application.findUnique({ where: { id: appId } })).stage;
    await p.selectOption("select[aria-label='Move to stage']", "SCREEN");
    await p.getByRole("button", { name: "Undo" }).waitFor();
    ok((await db.application.findUnique({ where: { id: appId } })).stage === "SCREEN", "the decision bar didn't move the stage");
    await p.getByRole("button", { name: "Undo" }).click();
    await p.getByRole("button", { name: "Undo" }).waitFor({ state: "detached" });
    ok((await db.application.findUnique({ where: { id: appId } })).stage === stageBefore, "Undo didn't move them back");
    // The session cookie is Secure; Chromium sends it to 127.0.0.1, Playwright's request client doesn't, so pass it by hand.
    const cookie = (await fresh.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
    const backup = await p.request.get(`${BASE}/files/workspace`, { headers: { cookie } });
    const doc = await backup.json();
    ok(backup.ok() && doc.format === "recruited-workspace" && doc.counts.Application === 3, `Download a backup gave ${backup.status()} with ${JSON.stringify(doc.counts)}`);
    const forged = await p.request.post(`${BASE}/files/workspace?dry_run=1`, { data: doc, headers: { cookie, origin: "https://elsewhere.invalid" } });
    ok(forged.status() === 403, `a restore posted from another site got ${forged.status()}`);
    for (const tab of ["claude", "company", "mailbox", "templates", "team", "account", "advanced", "health"]) {
      await p.goto(`${BASE}/settings?tab=${tab}`);
      const heading = (await p.textContent("h1"))?.trim().toLowerCase();
      ok(heading === tab, `the ${tab} tab shows "${heading}"`);
      if (tab === "claude") {
        // A new URL fills every client's recipe in, and Claude's opens by itself.
        p.once("dialog", (d) => d.accept());
        await p.click("button:has-text('Make a new URL')");
        await p.locator("pre:has-text('claude mcp add')").waitFor({ state: "attached" });
        const code = await p.textContent("pre:has-text('claude mcp add')");
        ok(/\/api\/mcp\/rct/.test(code) && !code.includes("YOUR_CONNECTION_URL"), `the Claude Code recipe says ${code}`);
        ok(await p.locator("details[open] summary:has-text('Claude')").count(), "Claude's recipe isn't open");
      }
      if (tab === "templates") {
        // The starters, then a draft from one on an applicant's page, which sends nothing.
        await p.click("button:has-text('Start from four plain templates')");
        await p.getByRole("heading", { name: "Rejection after an interview" }).waitFor();
        await p.goto(`${BASE}/applications/${appId}`);
        const rejection = await db.messageTemplate.findFirst({ where: { name: "Rejection" } });
        await p.selectOption("select[aria-label='Draft from a template']", rejection.id);
        await p.click("button:has-text('Draft it')");
        await p.getByText("Drafted from the template").waitFor();
        const drafted = await db.message.findFirst({ where: { applicationId: appId, kind: "REJECTION" } });
        ok(drafted?.status === "DRAFT" && !drafted.body.includes("{"), `the template's draft is ${JSON.stringify(drafted)}`);
      }
    }
    await fresh.close();
  });

  await check("without Claude: a new role with pay, its form written in the editor, a listing from the dialog, the apply page shows them, a starter, and the report on Jobs", async () => {
    const fresh = await browser.newContext();
    const p = await fresh.newPage();
    p.on("console", (m) => {
      if (m.type() === "error") errors.push(`${p.url()}: ${m.text()}`);
    });
    await p.goto(`${BASE}/login`);
    await p.fill("input[name=email]", email);
    await p.fill("input[name=password]", password);
    await p.click("button:has-text('Sign in')");
    await p.waitForURL("**/jobs");
    await p.click("summary:has-text('Write one from scratch')");
    await p.fill("input[name=title]", "Bookkeeper");
    await p.selectOption("select[name=employmentType]", "part_time");
    await p.fill("input[name=location]", "Philippines");
    await p.fill("input[name=salaryMin]", "600");
    await p.fill("input[name=salaryMax]", "800");
    await p.click("button:has-text('Create job')");
    await p.waitForURL(/\/jobs\/[^/]+$/);
    const made = await db.job.findFirst({ where: { userId: owner.id, title: "Bookkeeper" } });
    ok(made?.employmentType === "part_time" && made.salaryMin === 600 && made.salaryMax === 800 && made.location === "Philippines", "New role didn't save type, place and pay");

    await p.click("button:has-text('Write the application form')");
    await p.selectOption("select[aria-label='Add a question']", "yes_no");
    await p.fill("input[aria-label='Question 1']", "Can you work four hours a day?");
    await p.check("text=Must-have: only Yes passes");
    await p.selectOption("select[aria-label='Add a question']", "long_text");
    await p.fill("input[aria-label='Question 2']", "Tell us about a reconciliation you untangled.");
    await p.click("button[aria-label='Move question 2 up']");
    await p.click("button:has-text('Save the form')");
    await p.getByText("Saved. The apply page asks this now.").waitFor();
    const form = await db.form.findFirst({ where: { jobId: made.id, kind: "APPLICATION" } });
    const qs = form?.questions ?? [];
    ok(qs.length === 2 && qs[0].type === "long_text" && qs[1].id === "can_you_work_four_hours_a_day" && qs[1].knockout?.accept?.[0] === "Yes", `the editor saved ${JSON.stringify(qs)}`);

    await p.click("summary:has-text('New listing')");
    await p.selectOption("select[name=board]", "careers");
    await p.fill("textarea[name=body]", "Keep our books.");
    await p.click("button:has-text('Make the listing')");
    await p.getByText("Made. Copy the text").waitFor();
    const listing = await db.listing.findFirst({ where: { jobId: made.id } });
    ok(listing?.board === "careers" && listing.status === "DRAFT", "the dialog didn't make a draft careers listing");
    await p.goto(`${BASE}/apply/${listing.slug}`);
    await p.getByText("Tell us about a reconciliation you untangled.").waitFor();
    ok(await p.getByText(/600/).first().isVisible(), "the apply page doesn't show the pay");

    await p.goto(`${BASE}/jobs`);
    await p.click("summary:has-text('Write one from scratch')");
    await p.selectOption("select[name=starter]", "support");
    await p.click("button:has-text('Create job')");
    await p.waitForURL(/\/jobs\/[^/]+$/);
    await p.getByText("Customer support specialist").first().waitFor();
    ok((await p.locator("text=How far people get").count()) === 0, "the job page shows the Jobs report");
    await p.goto(`${BASE}/jobs`);
    await p.getByText("How far people get").waitFor();
    await fresh.close();
  });

  await check("the apply page, with every kind of question, passes axe at WCAG 2.2 AA, its errors point at their fields, and its notice links to /how-forms-work", async () => {
    const all = await jobsData.createJob(owner.id, { title: "Every question", description: "Every kind of question.", status: "OPEN" });
    await formsData.setApplicationForm(owner.id, all.id, [
      { id: "short", label: "Short answer", type: "short_text", required: true },
      { id: "long", label: "Long answer", type: "long_text", required: true, maxWords: 100, help: "A few sentences." },
      { id: "phone", label: "Phone", type: "phone" },
      { id: "site", label: "A link", type: "url" },
      { id: "years", label: "Years of experience", type: "number" },
      { id: "yes", label: "Can you start this month?", type: "yes_no", required: true, knockout: { accept: ["Yes"] } },
      { id: "one", label: "Pick one", type: "single_choice", options: ["Mornings", "Evenings"] },
      { id: "any", label: "Pick any", type: "multi_choice", options: ["Email", "Chat", "Phone"] },
      { id: "cv", label: "Your CV", type: "file" },
      { id: "work", label: "A short task", type: "task", brief: "Reply to this customer.", minutes: 15 },
      { id: "cam", label: "Say hello on camera", type: "video", maxSeconds: 30 },
    ]);
    const l = await listingsData.createListing(owner.id, { jobId: all.id, board: "careers", title: "Every question", body: "Every kind of question.", status: "LIVE" });
    const p = await context.newPage();
    await p.emulateMedia({ reducedMotion: "reduce" });
    await p.goto(`${BASE}/apply/${l.slug}`);
    const scan = async (when) => {
      const r = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      ok(r.violations.length === 0, `${when}: ${r.violations.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} [${n.any.map((a) => a.message).join(" ")}]`).join(", ")}`).join("; ")}`);
    };
    await scan("on load");
    await p.click("button:has-text('Send application')");
    await p.waitForTimeout(500);
    await scan("after a send with empty required fields");
    const invalid = await p.$$eval("[aria-invalid=true]", (els) => els.map((e) => ({ id: e.id, by: e.getAttribute("aria-describedby") })));
    ok(invalid.length > 0, "a send with empty required fields marks nothing invalid");
    for (const f of invalid) {
      ok(f.by && (await p.locator(`[id="${f.by.split(" ")[0]}"]`).count()) === 1, `field ${f.id} is invalid without an error it points at`);
    }
    // The notice links to the page that explains it, and that page passes too.
    ok((await p.locator("a[href='/how-forms-work']").count()) === 1, "the form's notice doesn't link to /how-forms-work");
    await p.goto(`${BASE}/how-forms-work`);
    ok((await p.textContent("h1"))?.includes("What this form records"), "/how-forms-work didn't render");
    await scan("on /how-forms-work");
    await p.close();
  });

  await check("a board card moves with its Move to… menu from the keyboard, and the move can be undone", async () => {
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    await pg.goto(`${BASE}/login`);
    await pg.fill("input[name=email]", email);
    await pg.fill("input[name=password]", password);
    await pg.click("button:has-text('Sign in')");
    await pg.waitForURL("**/jobs");
    await pg.goto(`${BASE}/jobs/${job.id}`);
    const menu = pg.locator("select[aria-label^='Move ']").first();
    const who = (await menu.getAttribute("aria-label")).replace(/^Move | to$/g, "");
    const app = await db.application.findFirst({ where: { jobId: job.id, candidate: { name: who } } });
    await menu.focus();
    const target = await menu.locator("option:not([disabled])").first().getAttribute("value");
    await menu.selectOption(target);
    await pg.getByRole("button", { name: "Undo" }).waitFor();
    const moved = await db.application.findUnique({ where: { id: app.id } });
    ok(moved.stage !== app.stage || moved.step !== app.step, "the menu didn't move them");
    await pg.getByRole("button", { name: "Undo" }).click();
    await pg.getByRole("button", { name: "Undo" }).waitFor({ state: "detached" });
    const back = await db.application.findUnique({ where: { id: app.id } });
    ok(back.stage === app.stage, `Undo left them in ${back.stage}`);
    await ctx.close();
  });

  await check("Cmd+K finds an applicant and a job and opens them, Esc closes it, and the theme choice survives a reload", async () => {
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    pg.on("console", (m) => {
      if (m.type() === "error") errors.push(`${pg.url()}: ${m.text()}`);
    });
    await pg.goto(`${BASE}/login`);
    await pg.fill("input[name=email]", email);
    await pg.fill("input[name=password]", password);
    await pg.click("button:has-text('Sign in')");
    await pg.waitForURL("**/jobs");
    const box = pg.getByRole("combobox", { name: /Find a job/ });
    await pg.getByRole("button", { name: /Find anything/ }).click();
    await box.waitFor();
    await pg.keyboard.press("Escape");
    await box.waitFor({ state: "detached" });
    await pg.keyboard.press("ControlOrMeta+k");
    await box.waitFor();
    await pg.keyboard.press("Escape");
    await box.waitFor({ state: "detached" });
    await pg.keyboard.press("ControlOrMeta+k");
    const app = await db.application.findFirst({ where: { jobId: job.id }, include: { candidate: true } });
    await box.fill(app.candidate.name);
    await pg.getByRole("option", { name: new RegExp(app.candidate.name) }).first().waitFor();
    await pg.keyboard.press("Enter");
    await pg.waitForURL(`**/applications/${app.id}`);
    await pg.keyboard.press("ControlOrMeta+k");
    await box.fill(job.title.slice(0, 8));
    // An applicant's row names their job too; the job's own row ends with its status.
    await pg.getByRole("option", { name: new RegExp(`^${job.title}\\s*(Open|Draft|Closed)$`) }).first().click();
    await pg.waitForURL(`**/jobs/${job.id}`);
    await pg.keyboard.press("ControlOrMeta+k");
    await box.fill("theme: dark");
    await pg.keyboard.press("Enter");
    ok((await pg.evaluate(() => document.documentElement.dataset.theme)) === "dark", "Theme: dark didn't set the theme");
    await pg.reload();
    ok((await pg.evaluate(() => document.documentElement.dataset.theme)) === "dark", "the theme didn't survive a reload");
    await ctx.close();
  });

  await check("Applicants filters by stage, saves the filter as a named view, and removes it", async () => {
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    pg.on("console", (m) => {
      if (m.type() === "error") errors.push(`${pg.url()}: ${m.text()}`);
    });
    await pg.goto(`${BASE}/login`);
    await pg.fill("input[name=email]", email);
    await pg.fill("input[name=password]", password);
    await pg.click("button:has-text('Sign in')");
    await pg.waitForURL("**/jobs");
    await pg.goto(`${BASE}/applications?all=1`);
    await pg.getByRole("combobox", { name: "Stage" }).selectOption("NEW");
    await pg.waitForURL(/stage=NEW/);
    const shown = await pg.locator("a[href^='/applications/']").count();
    const fresh = await db.application.count({ where: { userId: owner.id, stage: "NEW", archivedAt: null } });
    ok(shown === fresh, `the stage filter shows ${shown}, not the ${fresh} new ones`);
    await pg.getByRole("button", { name: "Save this view" }).click();
    await pg.getByRole("textbox", { name: "Name this view" }).fill("Fresh ones");
    await pg.getByRole("button", { name: "Save", exact: true }).click();
    await pg.getByRole("link", { name: "Fresh ones" }).waitFor();
    const saved = await db.user.findUnique({ where: { id: owner.id }, select: { savedViews: true } });
    ok(saved.savedViews.length === 1 && saved.savedViews[0].query === "stage=NEW", `saved ${JSON.stringify(saved.savedViews)}`);
    await pg.getByRole("button", { name: "Remove the view Fresh ones" }).click();
    await pg.getByRole("link", { name: "Fresh ones" }).waitFor({ state: "detached" });
    await pg.getByRole("button", { name: "Clear" }).click();
    await ctx.close();
  });

  await check("the bulk bar sets a tier and archives, each with an Undo, and 2 and ? work on an applicant's page", async () => {
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    pg.on("console", (m) => {
      if (m.type() === "error") errors.push(`${pg.url()}: ${m.text()}`);
    });
    await pg.goto(`${BASE}/login`);
    await pg.fill("input[name=email]", email);
    await pg.fill("input[name=password]", password);
    await pg.click("button:has-text('Sign in')");
    await pg.waitForURL("**/jobs");
    await pg.goto(`${BASE}/applications?all=1`);
    const boxes = pg.locator("input[data-bulk]");
    const ids = [await boxes.nth(0).getAttribute("value"), await boxes.nth(1).getAttribute("value")];
    const before = await db.application.findMany({ where: { id: { in: ids } }, select: { id: true, tier: true } });
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await pg.getByRole("group", { name: "Set their tier" }).getByRole("button", { name: "C" }).click();
    await pg.getByRole("button", { name: "Undo" }).waitFor();
    ok((await db.application.count({ where: { id: { in: ids }, tier: "C" } })) === 2, "the bulk tier didn't set both");
    await pg.getByRole("button", { name: "Undo" }).click();
    await pg.getByRole("button", { name: "Undo" }).waitFor({ state: "detached" });
    const after = await db.application.findMany({ where: { id: { in: ids } }, select: { id: true, tier: true } });
    ok(after.every((x) => x.tier === before.find((b) => b.id === x.id).tier), "Undo didn't put the tiers back");
    await pg.reload();
    await pg.locator(`input[data-bulk][value="${ids[0]}"]`).check();
    await pg.getByRole("button", { name: "Archive" }).click();
    await pg.getByRole("button", { name: "Undo" }).waitFor();
    ok((await db.application.findUnique({ where: { id: ids[0] } })).archivedAt, "Archive didn't archive");
    await pg.getByRole("button", { name: "Undo" }).click();
    await pg.getByRole("button", { name: "Undo" }).waitFor({ state: "detached" });
    ok(!(await db.application.findUnique({ where: { id: ids[0] } })).archivedAt, "Undo didn't bring them back");
    // Keys on one applicant's page.
    await pg.goto(`${BASE}/applications/${ids[0]}`);
    await pg.getByRole("group", { name: "Tier" }).waitFor();
    const was = (await db.application.findUnique({ where: { id: ids[0] } })).tier;
    await pg.keyboard.press("2");
    await pg.getByRole("button", { name: "Undo" }).waitFor();
    ok((await db.application.findUnique({ where: { id: ids[0] } })).tier === (was === "B" ? null : "B"), "2 didn't set tier B");
    await pg.getByRole("button", { name: "Undo" }).click();
    await pg.keyboard.press("?");
    await pg.getByRole("dialog", { name: "Keyboard shortcuts" }).waitFor();
    await pg.keyboard.press("Escape");
    await pg.getByRole("dialog", { name: "Keyboard shortcuts" }).waitFor({ state: "detached" });
    // Opened from its button, the list takes focus and Esc hands it back to the button.
    await pg.getByRole("button", { name: "Keyboard shortcuts" }).click();
    await pg.getByRole("dialog", { name: "Keyboard shortcuts" }).waitFor();
    await pg.waitForFunction(() => document.activeElement?.getAttribute("role") === "dialog");
    await pg.keyboard.press("Escape");
    await pg.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Keyboard shortcuts");
    await ctx.close();
  });

  await check("a pasted profile fills in Add someone by hand, the person lands on their page, and Snooze then Wake set and clear the date", async () => {
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    pg.on("console", (m) => {
      if (m.type() === "error") errors.push(`${pg.url()}: ${m.text()}`);
    });
    await pg.goto(`${BASE}/login`);
    await pg.fill("input[name=email]", email);
    await pg.fill("input[name=password]", password);
    await pg.click("button:has-text('Sign in')");
    await pg.waitForURL("**/jobs");
    const job = await db.job.findFirst({ where: { archivedAt: null }, orderBy: { createdAt: "asc" } });
    await pg.goto(`${BASE}/jobs/${job.id}?add=1`);
    await pg.fill("textarea[name=pasted]", "Rosa Delgado\nSenior Support Lead\nrosa.delgado@example.test · +1 415 555 0134\nlinkedin.com/in/rosadelgado");
    await pg.getByRole("button", { name: "Fill in from this" }).click();
    ok((await pg.getByLabel("Full name").inputValue()) === "Rosa Delgado", "the name didn't fill in");
    ok((await pg.getByLabel("Email").inputValue()) === "rosa.delgado@example.test", "the email didn't fill in");
    await pg.getByRole("button", { name: "Add them" }).click();
    await pg.waitForURL(/\/applications\/[^/?]+/);
    const app = await db.application.findFirst({ where: { candidate: { email: "rosa.delgado@example.test" } }, include: { notes: true } });
    ok(app && app.jobId === job.id, "the application wasn't made on that job");
    ok(app.notes.some((n) => n.body.includes("Senior Support Lead")), "the pasted text wasn't kept as a note");
    await pg.getByLabel("Snooze: keep them off Today for a while").selectOption({ index: 1 });
    await pg.getByRole("button", { name: "Wake" }).waitFor();
    ok((await db.application.findUnique({ where: { id: app.id } })).snoozedUntil, "Snooze didn't set a date");
    await pg.getByRole("button", { name: "Wake" }).click();
    await pg.getByLabel("Snooze: keep them off Today for a while").waitFor();
    ok(!(await db.application.findUnique({ where: { id: app.id } })).snoozedUntil, "Wake didn't clear the date");
    await ctx.close();
  });

  await check("Compare shows two ticked applicants side by side, and the packet prints one with its answers", async () => {
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    pg.on("console", (m) => {
      if (m.type() === "error") errors.push(`${pg.url()}: ${m.text()}`);
    });
    await pg.goto(`${BASE}/login`);
    await pg.fill("input[name=email]", email);
    await pg.fill("input[name=password]", password);
    await pg.click("button:has-text('Sign in')");
    await pg.waitForURL("**/jobs");
    await pg.goto(`${BASE}/applications?all=1`);
    const boxes = pg.locator("input[data-bulk]");
    const ids = [await boxes.nth(0).getAttribute("value"), await boxes.nth(1).getAttribute("value")];
    await boxes.nth(0).check();
    ok(!(await pg.getByRole("link", { name: "Compare" }).count()), "Compare showed for one");
    await boxes.nth(1).check();
    await pg.getByRole("link", { name: "Compare" }).click();
    await pg.waitForURL("**/applications/compare?ids=**");
    await pg.getByRole("heading", { name: "Side by side" }).waitFor();
    const names = await db.application.findMany({ where: { id: { in: ids } }, select: { candidate: { select: { name: true } } } });
    for (const n of names) ok(await pg.getByRole("link", { name: n.candidate.name, exact: true }).count(), `${n.candidate.name} isn't in the comparison`);
    await pg.goto(`${BASE}/applications/${ids[0]}`);
    await pg.getByRole("link", { name: "Print packet" }).click();
    await pg.waitForURL(`**/packet/${ids[0]}`);
    await pg.getByRole("button", { name: "Print or save as PDF" }).waitFor();
    const answer = await db.answer.findFirst({ where: { submission: { applicationId: ids[0] }, NOT: { value: "" } } });
    if (answer) ok((await pg.textContent("main")).includes(answer.value.split("\n")[0].slice(0, 30)), "the packet is missing an answer");
    await ctx.close();
  });

  await check("a sign-in renews on use, lapses when idle, and Sign out everywhere else ends the others", async () => {
    const signIn = async () => {
      const ctx = await browser.newContext();
      const pg = await ctx.newPage();
      await pg.goto(`${BASE}/login`);
      await pg.fill("input[name=email]", email);
      await pg.fill("input[name=password]", password);
      await pg.click("button:has-text('Sign in')");
      await pg.waitForURL("**/jobs");
      return { ctx, pg };
    };
    const one = await signIn();
    const two = await signIn();
    const idle = await signIn();
    // Idle for 15 days: the server ends it even though the cookie is still there.
    const hash = (await db.session.findFirst({ where: { userId: owner.id }, orderBy: { createdAt: "desc" } })).tokenHash;
    await db.session.update({ where: { tokenHash: hash }, data: { lastSeenAt: new Date(Date.now() - 15 * 86400_000), expiresAt: new Date(Date.now() - 86400_000) } });
    await idle.pg.goto(`${BASE}/jobs`);
    ok(idle.pg.url().includes("/login"), "a session idle past its expiry still signed in");
    // A session last seen two hours ago renews on the next request.
    await db.session.updateMany({ where: { userId: owner.id, tokenHash: { not: hash } }, data: { lastSeenAt: new Date(Date.now() - 2 * 3600_000), expiresAt: new Date(Date.now() + 3600_000) } });
    await two.pg.goto(`${BASE}/jobs`);
    const renewed = await db.session.findMany({ where: { userId: owner.id, expiresAt: { gt: new Date(Date.now() + 13 * 86400_000) } } });
    ok(renewed.length >= 1, "using a session didn't renew it");
    await one.pg.goto(`${BASE}/settings?tab=account`);
    ok(await one.pg.getByText("This browser").count(), "Account doesn't mark this browser");
    await one.pg.click("button:has-text('Sign out everywhere else')");
    await one.pg.getByText(/Signed out of \d+ other session/).waitFor();
    await two.pg.goto(`${BASE}/jobs`);
    ok(two.pg.url().includes("/login"), "another browser stayed signed in");
    await one.pg.goto(`${BASE}/jobs`);
    ok(!one.pg.url().includes("/login"), "this browser was signed out too");
    for (const x of [one, two, idle]) await x.ctx.close();
  });

  await check("two-factor sign-in: set up from Account, recovery codes shown once, then a code at sign-in, then off", async () => {
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    await pg.goto(`${BASE}/login`);
    await pg.fill("input[name=email]", email);
    await pg.fill("input[name=password]", password);
    await pg.click("button:has-text('Sign in')");
    await pg.waitForURL("**/jobs");
    await pg.goto(`${BASE}/settings?tab=account`);
    await pg.click("button:has-text('Set it up')");
    const key = (await pg.getByLabel("Setup key").textContent()).replace(/\s/g, "");
    const step = totp.stepAt(Date.now());
    await pg.fill("input[name=code]", "000000");
    await pg.click("button:has-text('Turn on')");
    await pg.getByText("That code doesn't match").waitFor();
    await pg.fill("input[name=code]", totp.codeAt(key, step));
    await pg.click("button:has-text('Turn on')");
    // allTextContents doesn't wait, so wait for the list the confirm renders first.
    await pg.getByLabel("Recovery codes").locator("li").nth(9).waitFor();
    const codes = await pg.getByLabel("Recovery codes").locator("li").allTextContents();
    ok(codes.length === 10, `expected 10 recovery codes, saw ${codes.length}`);
    await pg.click("text=I've saved them");
    await pg.getByText(/^On\. Signing in asks for a code/).waitFor();
    // A new browser: the password, then a code from the next step.
    const ctx2 = await browser.newContext();
    const pg2 = await ctx2.newPage();
    await pg2.goto(`${BASE}/login`);
    await pg2.fill("input[name=email]", email);
    await pg2.fill("input[name=password]", password);
    await pg2.click("button:has-text('Sign in')");
    await pg2.waitForURL("**/login/code");
    await pg2.fill("input[name=code]", totp.codeAt(key, step + 1));
    await pg2.click("button:has-text('Sign in')");
    await pg2.waitForURL("**/jobs");
    // Off again, with the password, so the checks after this one sign in as before.
    await pg.reload();
    await pg.click("summary:has-text('Turn it off')");
    await pg.fill("input[name=password][autocomplete=current-password]", password);
    await pg.click("button:has-text('Turn off')");
    await pg.getByText(/^Off\. Turn it on/).waitFor();
    for (const c of [ctx, ctx2]) await c.close();
  });

  await check("a missing job, applicant or public link answers 404 with its own page, never a server error, and a slow page shows its skeleton", async () => {
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    await pg.goto(`${BASE}/login`);
    await pg.fill("input[name=email]", email);
    await pg.fill("input[name=password]", password);
    await pg.click("button:has-text('Sign in')");
    await pg.waitForURL("**/jobs");
    for (const path of ["/jobs/no-such-job", "/applications/no-such-applicant"]) {
      const res = await pg.goto(`${BASE}${path}`);
      ok(res.status() === 404, `${path} answered ${res.status()}`);
      await pg.getByRole("heading", { name: "Nothing here" }).waitFor();
      ok((await pg.getByRole("link", { name: "Back to jobs" }).count()) === 1, `${path} has no way back`);
    }
    // A slow page: hold the next page's data back and the skeleton stands in for it.
    await pg.goto(`${BASE}/jobs`);
    await pg.route(/\/applications\?_rsc=/, async (r) => {
      await new Promise((done) => setTimeout(done, 1500));
      await r.continue();
    });
    await pg.click("nav a[href='/applications']");
    await pg.getByRole("status").filter({ hasText: "Loading applicants" }).waitFor({ state: "attached" });
    await pg.getByRole("heading", { name: "Everyone who applied" }).waitFor();
    ok((await pg.getByText("Loading applicants").count()) === 0, "the skeleton stayed after the page came");
    await pg.unroute(/\/applications\?_rsc=/);
    const pub = await ctx.newPage();
    for (const path of ["/apply/no-such-listing", "/status/no-such-token"]) {
      const res = await pub.goto(`${BASE}${path}`);
      ok(res.status() === 404, `${path} answered ${res.status()}`);
      await pub.getByRole("heading", { name: "This link doesn't go anywhere" }).waitFor();
    }
    await ctx.close();
  });

  await check("one-click Connect Claude: discovery, registration, sign-in, Allow, tokens, screen links, refresh and Disconnect", async () => {
    const post = (path, body, headers = {}) => fetch(`${BASE}${path}`, { method: "POST", headers, body });
    const form = (o) => new URLSearchParams(o).toString();
    const FORM = { "content-type": "application/x-www-form-urlencoded" };
    // No token: a 401 that says where to sign in.
    const none = await post("/api/mcp", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), { "content-type": "application/json" });
    ok(none.status === 401, `/api/mcp without a token answered ${none.status}`);
    const pointer = /resource_metadata="([^"]+)"/.exec(none.headers.get("www-authenticate") ?? "")?.[1];
    ok(pointer, "the 401 has no resource_metadata pointer");
    const pr = await (await fetch(pointer)).json();
    ok(pr.resource === `${BASE}/api/mcp` && pr.authorization_servers[0] === BASE, `protected resource metadata is off: ${JSON.stringify(pr)}`);
    ok((await fetch(`${BASE}/.well-known/oauth-protected-resource/api/mcp`)).ok, "the path-suffixed metadata address 404s");
    const as = await (await fetch(`${BASE}/.well-known/oauth-authorization-server`)).json();
    ok(as.code_challenge_methods_supported.includes("S256") && as.token_endpoint_auth_methods_supported.includes("none"), "authorization server metadata lacks S256 or none");
    // Register as Claude Code does: public, loopback redirect.
    const reg = await post(new URL(as.registration_endpoint).pathname, JSON.stringify({ client_name: "Probe Claude", redirect_uris: ["http://localhost/callback"], token_endpoint_auth_method: "none" }), { "content-type": "application/json" });
    ok(reg.status === 201, `registration answered ${reg.status}`);
    const { client_id } = await reg.json();
    ok((await post("/api/oauth/register", JSON.stringify({ redirect_uris: ["http://evil.example/cb"] }), { "content-type": "application/json" })).status === 400, "a plain-http redirect registered");
    const { createHash, randomBytes } = await import("node:crypto");
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const redirect = "http://localhost:47123/callback";
    const authorize = `${BASE}/oauth/authorize?${form({ response_type: "code", client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state: "st8", resource: `${BASE}/api/mcp` })}`;
    // A redirect address the client never registered is shown, not followed.
    const stray = await fetch(authorize.replace(encodeURIComponent(redirect), encodeURIComponent("https://elsewhere.example/cb")), { redirect: "manual" });
    ok(stray.status === 400, `an unregistered redirect answered ${stray.status}`);
    // Signed out: sign in, come back to Allow, and land on the loopback address with a code.
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    let landed = null;
    await pg.route("http://localhost:47123/**", (r) => {
      landed = r.request().url();
      return r.fulfill({ status: 200, body: "ok" });
    });
    await pg.goto(authorize);
    ok(pg.url().endsWith("/login"), `authorize sent a signed-out person to ${pg.url()}`);
    await pg.fill("input[name=email]", email);
    await pg.fill("input[name=password]", password);
    await pg.click("button:has-text('Sign in')");
    await pg.getByRole("heading", { name: "Connect Probe Claude to Recruited?" }).waitFor();
    ok((await pg.getByText("localhost:47123").count()) > 0, "the Allow screen doesn't name where it sends you");
    await pg.click("button:has-text('Allow')");
    await pg.waitForURL(/localhost:47123/);
    const back = new URL(landed);
    ok(back.searchParams.get("state") === "st8" && back.searchParams.get("code"), `came back without code and state: ${landed}`);
    const code = back.searchParams.get("code");
    // A wrong verifier spends the code; so make a second one for the real exchange.
    const wrong = await post("/api/oauth/token", form({ grant_type: "authorization_code", code, code_verifier: "x".repeat(43), client_id, redirect_uri: redirect }), FORM);
    ok(wrong.status === 400 && (await wrong.json()).error === "invalid_grant", "a wrong PKCE verifier was accepted");
    landed = null;
    await pg.goto(authorize);
    await pg.click("button:has-text('Allow')");
    await pg.waitForURL(/localhost:47123/);
    const tok = await post("/api/oauth/token", form({ grant_type: "authorization_code", code: new URL(landed).searchParams.get("code"), code_verifier: verifier, client_id, redirect_uri: redirect }), FORM);
    ok(tok.ok, `the token exchange answered ${tok.status}`);
    const t = await tok.json();
    ok(t.token_type === "Bearer" && t.access_token && t.refresh_token && t.expires_in > 0, `odd token response: ${Object.keys(t)}`);
    const rpc = (token, method, params = {}) =>
      post("/api/mcp", JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), { "content-type": "application/json", authorization: `Bearer ${token}` });
    const init = await rpc(t.access_token, "initialize", { protocolVersion: "2025-06-18" });
    ok(init.ok && (await init.json()).result.serverInfo.name === "recruited", `initialize with the bearer answered ${init.status}`);
    ok((await post(`/api/mcp/${t.access_token}`, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), { "content-type": "application/json" })).status === 401, "an OAuth token worked in a URL path");
    const jobs = await (await rpc(t.access_token, "tools/call", { name: "list_jobs", arguments: {} })).json();
    const items = jobs.result.structuredContent.items;
    ok(items.length > 0 && items.every((j) => j.screen === `${BASE}/jobs/${j.id}`), "list_jobs answers carry no screen link");
    // Refresh: both tokens replaced, the old ones dead, a reused refresh token is invalid_grant.
    const r1 = await (await post("/api/oauth/token", form({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id }), FORM)).json();
    ok(r1.access_token && r1.refresh_token && r1.refresh_token !== t.refresh_token, "refresh didn't rotate");
    ok((await rpc(t.access_token, "ping")).status === 401, "the old access token still works after a refresh");
    const again = await post("/api/oauth/token", form({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id }), FORM);
    ok(again.status === 400 && (await again.json()).error === "invalid_grant", "a spent refresh token wasn't invalid_grant");
    ok((await rpc(r1.access_token, "ping")).ok, "the new access token doesn't work");
    // Settings lists it, and Disconnect ends it.
    await pg.goto(`${BASE}/settings?tab=claude`);
    await pg.getByRole("heading", { name: "Workflows" }).waitFor();
    await pg.getByText("Probe Claude").first().waitFor();
    await pg.click("button:has-text('Disconnect')");
    await pg.waitForFunction(() => !document.body.innerText.includes("Probe Claude"));
    ok((await rpc(r1.access_token, "ping")).status === 401, "Disconnect left the token working");
    await ctx.close();
  });

  await check("the app installs (manifest, service worker, icons), and the extension's link from Settings adds an applicant over MCP", async () => {
    const man = await (await fetch(`${BASE}/manifest.webmanifest`)).json();
    ok(man.start_url === "/jobs" && man.display === "standalone" && man.icons.length >= 2, "the manifest is incomplete");
    const sw = await fetch(`${BASE}/sw.js`);
    ok(sw.ok && /javascript/.test(sw.headers.get("content-type") ?? "") && (await sw.text()).includes("showNotification"), "/sw.js isn't the service worker");
    const icon = await fetch(`${BASE}/pwa/icon/192`);
    ok(icon.ok && icon.headers.get("content-type") === "image/png", "the 192px icon isn't a PNG");
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    await pg.goto(`${BASE}/login`);
    await pg.fill("input[name=email]", email);
    await pg.fill("input[name=password]", password);
    await pg.click("button:has-text('Sign in')");
    await pg.waitForURL("**/jobs");
    await pg.goto(`${BASE}/settings?tab=account`);
    await pg.getByRole("heading", { name: "Alerts on your phone or computer" }).waitFor();
    await pg.goto(`${BASE}/settings?tab=claude`);
    await pg.click("button:has-text('Make a link for the extension')");
    const link = (await pg.locator("code", { hasText: /\/api\/mcp\/rct_[A-Za-z0-9_-]{16,}/ }).last().textContent()).trim();
    const call = async (name, args) => {
      const r = await fetch(link, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
      const body = await r.json();
      ok(body.result, `${name} answered ${r.status}: ${JSON.stringify(body).slice(0, 300)} at ${link}`);
      return body.result;
    };
    const jobs = (await call("list_jobs", { status: "OPEN" })).structuredContent.items;
    ok(jobs.length > 0, "no open job for the extension to add to");
    const added = await call("add_applicant", { job_id: jobs[0].id, name: "Ext Ana", email: "ext-ana@example.com", source: "LinkedIn" });
    ok(!added.isError && added.structuredContent.applicationId, `add_applicant through the extension's link failed: ${added.content?.[0]?.text}`);
    // A second link replaces the first.
    await pg.reload();
    pg.once("dialog", (d) => d.accept());
    await pg.click("button:has-text('Make a new link for the extension')");
    await pg.locator("code", { hasText: /\/api\/mcp\/rct_[A-Za-z0-9_-]{16,}/ }).last().waitFor();
    ok((await fetch(link, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) })).status === 401, "the old extension link still works");
    await ctx.close();
  });

  await check("every screen and public page passes axe at WCAG 2.2 AA in light and dark, every tab stop shows a ring, and nothing scrolls sideways at 320px", async () => {
    // A workspace with something on every screen, and a link for each public page that needs one.
    const sample = await load("data/sample.ts");
    await sample.loadSampleWorkspace(owner.id);
    const sjob = await db.job.findFirst({ where: { userId: owner.id, sample: true } });
    const sapp = await db.application.findFirst({ where: { userId: owner.id, jobId: sjob.id }, orderBy: { createdAt: "asc" } });
    const slisting = await db.listing.findFirst({ where: { userId: owner.id, jobId: sjob.id, status: "LIVE" } });
    const screening = await db.form.findFirst({ where: { userId: owner.id, jobId: sjob.id, kind: "SCREENING" } });
    const iv = await db.interview.findFirst({ where: { userId: owner.id, NOT: { bookToken: null } } });
    await db.application.update({ where: { id: sapp.id }, data: { shareSlug: `a11y-${stamp}` } });
    await db.user.update({ where: { id: owner.id }, data: { careersSlug: `a11y-${stamp}`, publicTheme: "system" } });
    await db.offer.create({ data: { userId: owner.id, applicationId: sapp.id, version: 1, title: "Support", payAmount: 1000, hours: "40 a week", status: "EXTENDED", token: `a11y-offer-${stamp}` } });
    await db.reference.create({ data: { userId: owner.id, applicationId: sapp.id, name: "A Referee", token: `a11y-ref-${stamp}` } });
    if (iv) await db.scorecardLink.create({ data: { userId: owner.id, interviewId: iv.id, interviewer: "Pat", token: `a11y-score-${stamp}` } });
    const app = ["/jobs", `/jobs/${sjob.id}`, "/applications", `/applications/${sapp.id}`, "/interviews", `/packet/${sapp.id}`, "/start",
      ...["claude", "company", "mailbox", "templates", "team", "account", "advanced", "health"].map((t) => `/settings?tab=${t}`)];
    const pub = [`/apply/${slisting.slug}`, `/f/${screening.slug}?t=${sapp.screenToken}`, `/status/${sapp.screenToken}`, `/careers/a11y-${stamp}`, `/s/a11y-${stamp}`,
      `/offer/a11y-offer-${stamp}`, `/ref/a11y-ref-${stamp}`, iv && `/book/${iv.bookToken}`, iv && `/score/a11y-score-${stamp}`, "/how-forms-work", "/no-such-page"].filter(Boolean);
    const problems = [];
    const signIn = await browser.newContext();
    const sp = await signIn.newPage();
    await sp.goto(`${BASE}/login`);
    await sp.fill("input[name=email]", email);
    await sp.fill("input[name=password]", password);
    await sp.click("button:has-text('Sign in')");
    await sp.waitForURL("**/jobs");
    const state = await signIn.storageState();
    await signIn.close();
    for (const colorScheme of ["light", "dark"]) {
      const ctx = await browser.newContext({ colorScheme, storageState: state });
      const pg = await ctx.newPage();
      for (const url of [...app, ...pub, "/login/forgot"]) {
        await pg.goto(BASE + url, { waitUntil: "networkidle" });
        const r = await new AxeBuilder({ page: pg }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        for (const v of r.violations) problems.push(`${colorScheme} ${url}: ${v.id} at ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(", ")}`);
      }
      await ctx.close();
    }
    // Keyboard: walk each form-heavy screen with Tab; every stop has to show a ring.
    const ctx = await browser.newContext({ colorScheme: "dark", storageState: state });
    const pg = await ctx.newPage();
    for (const url of ["/jobs", `/jobs/${sjob.id}`, `/applications/${sapp.id}`, `/apply/${slisting.slug}`, `/f/${screening.slug}?t=${sapp.screenToken}`, `/ref/a11y-ref-${stamp}`]) {
      await pg.goto(BASE + url, { waitUntil: "networkidle" });
      const seen = new Set();
      for (let i = 0; i < 60; i++) {
        await pg.keyboard.press("Tab");
        const at = await pg.evaluate(() => {
          const e = document.activeElement;
          if (!e || e === document.body) return null;
          const cs = getComputedStyle(e);
          const ring = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== "none";
          return { key: [...document.querySelectorAll("*")].indexOf(e), ring, what: e.outerHTML.slice(0, 90) };
        });
        if (!at || seen.has(at.key)) break;
        seen.add(at.key);
        if (!at.ring) problems.push(`no focus ring on ${url}: ${at.what}`);
      }
      ok(seen.size > 2, `Tab reached only ${seen.size} stops on ${url}`);
    }
    // Reflow (WCAG 1.4.10): at 320px wide nothing makes the page scroll sideways.
    await pg.setViewportSize({ width: 320, height: 640 });
    for (const url of [...app, ...pub]) {
      await pg.goto(BASE + url, { waitUntil: "networkidle" });
      const w = await pg.evaluate(() => document.scrollingElement.scrollWidth);
      if (w > 322) {
        // What sticks out, leaving out anything inside its own scroller (that's allowed: the story strip scrolls on its own).
        const wide = await pg.evaluate(() => {
          const scrolls = (e) => {
            for (let x = e.parentElement; x; x = x.parentElement) if (/auto|scroll|hidden/.test(getComputedStyle(x).overflowX)) return true;
            return false;
          };
          return [...document.querySelectorAll("body *")]
            .filter((e) => e.getBoundingClientRect().right > 322 && !scrolls(e))
            .slice(0, 4)
            .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 60)} "${(e.textContent ?? "").trim().slice(0, 30)}"`);
        });
        problems.push(`${url} is ${w}px wide at 320px, past the edge: ${wide.join(", ")}`);
      }
    }
    await ctx.close();
    await sample.wipeSampleWorkspace(owner.id);
    ok(problems.length === 0, problems.join("\n"));
  });

  await check("no page logged a console error", async () => {
    // Fonts come from Google; a CI runner without network may fail them, which isn't the app's fault.
    const real = errors.filter((e) => !/fonts\.(googleapis|gstatic)\.com|Failed to load resource/.test(e));
    ok(real.length === 0, real.join("\n"));
  });
} finally {
  await browser.close();
  stop();
  if (owner) await db.user.delete({ where: { id: owner.id } }).catch(() => {});
  await db.oAuthClient.deleteMany({ where: { name: "Probe Claude" } });
  await db.setting.deleteMany({ where: { key: { in: ["setup.codeHash", "instance.publicUrl"] } } });
  await db.rateHit.deleteMany({});
  await db.$disconnect();
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
