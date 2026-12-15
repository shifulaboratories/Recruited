/**
 * Screenshot comparisons for the four app screens: Jobs, a job's board,
 * Applicants and one applicant, on the sample workspace, against the PNGs in
 * tools/screens/, and two of them again on a phone (375px, touch), where the
 * places move to a bar along the bottom. A change that moves a screen by accident fails here; one
 * that moves it on purpose updates the PNGs in the same commit.
 *
 *   npm run build
 *   DATABASE_URL=postgresql://…/recruited_probe npm run screens
 *   SCREENS_UPDATE=1 … npm run screens      write new baselines instead of comparing
 *
 * Fonts differ from one machine to the next, so every page is drawn in
 * Liberation Sans and Liberation Mono (installed by `playwright install
 * --with-deps`) and anything with a date in it is masked; what's compared is layout, colour and
 * words. A screen fails when more than MAX_DIFF of its pixels differ. On a
 * failure the actual picture and a diff land in tools/screens/out/, which the
 * gate uploads, so a baseline can be taken from CI's own rendering.
 *
 * Refuses any database whose name doesn't contain "probe"; it makes its own
 * workspace and deletes it at the end.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { chromium } from "playwright";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbName = new URL(process.env.DATABASE_URL ?? "postgresql://x/none").pathname.slice(1);
if (!dbName.includes("probe")) {
  console.error(`Refusing to run against "${dbName}": the screenshot test only touches a database whose name contains "probe".`);
  process.exit(2);
}

const jiti = createJiti(import.meta.url, { alias: { "@": path.join(root, "src") }, interopDefault: true });
const load = (file) => jiti.import(path.join(root, "src/lib", file));
const { db } = await load("db.ts");
const users = await load("data/users.ts");
const sample = await load("data/sample.ts");

const DIR = path.join(root, "tools/screens");
const OUT = path.join(DIR, "out");
const UPDATE = process.env.SCREENS_UPDATE === "1";
const MAX_DIFF = Number(process.env.SCREENS_MAX_DIFF ?? 0.01);
// Any text with a date in it ("Monday, December 14", "Applied Dec 9"): the sample is dated from today.
const DATED = "/\\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \\d{1,2}\\b/i";
const PORT = Number(process.env.SCREENS_PORT ?? 3230);
const BASE = `http://127.0.0.1:${PORT}`;
// A fixed address: it shows in the navigation, so it is part of the picture.
const email = "screens@probe.invalid";
const password = "a-long-screens-password";

let output = "";
const server = spawn("npx", ["next", "start", "-p", String(PORT)], {
  cwd: root,
  env: { ...process.env, NODE_ENV: "production" },
  stdio: ["ignore", "pipe", "pipe"],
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

let passed = 0;
let failed = 0;
await db.user.deleteMany({ where: { email } }); // a run that died before its cleanup
const owner = await db.user.create({ data: { email, name: "Sam Rivera", passwordHash: users.hashPassword(password), companyName: "Harbor Supply Co" } });

try {
  for (let started = Date.now(); !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); ) {
    if (Date.now() - started > 60_000) throw new Error(`the server didn't answer /api/health in 60 s:\n${output}`);
    await new Promise((r) => setTimeout(r, 300));
  }
  await sample.loadSampleWorkspace(owner.id);
  const job = await db.job.findFirst({ where: { userId: owner.id }, select: { id: true } });
  const app = await db.application.findFirst({ where: { userId: owner.id }, orderBy: [{ tier: "asc" }, { createdAt: "asc" }], select: { id: true } });

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, colorScheme: "light", reducedMotion: "reduce", timezoneId: "UTC", locale: "en-US" });
  const desk = await context.newPage();
  await desk.goto(`${BASE}/login`);
  await desk.fill("input[name=email]", email);
  await desk.fill("input[name=password]", password);
  await desk.click("button:has-text('Sign in')");
  await desk.waitForURL("**/jobs");

  // The phone shares the desktop's sign-in cookie. Touch without isMobile: with it,
  // a full-page screenshot drops the emulation and lays the page out at 980px.
  const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1, hasTouch: true, colorScheme: "light", reducedMotion: "reduce", timezoneId: "UTC", locale: "en-US" });
  await phone.addCookies(await context.cookies());
  const phonePage = await phone.newPage();

  const screens = [
    ["jobs", "/jobs"],
    ["job-board", `/jobs/${job.id}`],
    ["applicants", "/applications"],
    ["applicant", `/applications/${app.id}`],
    ["phone-job-board", `/jobs/${job.id}`, phonePage],
    ["phone-applicant", `/applications/${app.id}`, phonePage],
  ];
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, url, page = desk] of screens) {
    try {
      await page.goto(`${BASE}${url}`);
      await page.waitForLoadState("networkidle");
      await page.addStyleTag({
        content: `*, *::before, *::after { font-family: "Liberation Sans", sans-serif !important; caret-color: transparent !important; animation: none !important; transition: none !important; }
          code, pre, kbd, .font-mono, .chip-mono { font-family: "Liberation Mono", monospace !important; }`,
      });
      await page.evaluate(() => document.fonts.ready);
      // A full-page capture swaps the device metrics and with them the touch
      // emulation, so a phone is captured as one viewport the page's height.
      const phoneShot = page !== desk;
      if (phoneShot) await page.setViewportSize({ width: 375, height: await page.evaluate(() => document.documentElement.scrollHeight) });
      const shot = await page.screenshot({ fullPage: !phoneShot, mask: [page.locator("time"), page.locator(`text=${DATED}`)], maskColor: "#888888", animations: "disabled" });
      if (phoneShot) await page.setViewportSize({ width: 375, height: 812 });
      const file = path.join(DIR, `${name}.png`);
      if (UPDATE || !fs.existsSync(file)) {
        fs.writeFileSync(file, shot);
        console.log(`new  ${name}: wrote tools/screens/${name}.png`);
        passed++;
        continue;
      }
      const want = PNG.sync.read(fs.readFileSync(file));
      const got = PNG.sync.read(shot);
      let share;
      if (want.width !== got.width || want.height !== got.height) {
        share = 1;
        fs.writeFileSync(path.join(OUT, `${name}.actual.png`), shot);
        throw new Error(`size ${got.width}x${got.height}, expected ${want.width}x${want.height}`);
      }
      const diff = new PNG({ width: want.width, height: want.height });
      const n = pixelmatch(want.data, got.data, diff.data, want.width, want.height, { threshold: 0.15 });
      share = n / (want.width * want.height);
      if (share > MAX_DIFF) {
        fs.writeFileSync(path.join(OUT, `${name}.actual.png`), shot);
        fs.writeFileSync(path.join(OUT, `${name}.diff.png`), PNG.sync.write(diff));
        throw new Error(`${(share * 100).toFixed(2)}% of pixels differ (allowed ${(MAX_DIFF * 100).toFixed(2)}%); see tools/screens/out/`);
      }
      console.log(`ok   ${name}: ${(share * 100).toFixed(3)}% differs`);
      passed++;
    } catch (e) {
      failed++;
      console.log(`FAIL ${name}: ${e?.message ?? e}`);
    }
  }
  await browser.close();
} catch (e) {
  failed++;
  console.log(`FAIL setup: ${e?.stack ?? e}`);
} finally {
  await db.user.delete({ where: { id: owner.id } }).catch(() => {});
  await db.$disconnect();
  stop();
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
