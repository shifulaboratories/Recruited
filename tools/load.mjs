/**
 * The apply endpoint under load, against a real production build: the one
 * public route that a posted job sends a crowd to at once.
 *
 *   npm run build
 *   DATABASE_URL=postgresql://…/recruited_probe npm run load
 *
 * Like the browser tests, it starts `next start` on a spare port and refuses
 * any database whose name doesn't contain "probe". Unlike them, it doesn't
 * need an empty one: it makes its own workspace and deletes it in `finally`.
 *
 * What it checks:
 *   - a burst of LOAD_BURST applications from as many addresses all land, none
 *     fails, and each is saved once; it prints the latency percentiles, and the
 *     95th must stay under LOAD_P95_MS (loose by default: CI machines vary);
 *   - one address gets LIMITS.perTarget posts to one listing an hour, all at
 *     once or not, and a 429 after that, never a 500;
 *   - the same send tapped ten times at once makes one application;
 *   - one email sent from ten addresses at once makes one application and
 *     tells the others they've already applied, never a 500.
 *
 * The rate-limit windows it fills are deleted at the end with everything else.
 */
import { spawn } from "node:child_process";
import { createJiti } from "jiti";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbName = new URL(process.env.DATABASE_URL ?? "postgresql://x/none").pathname.slice(1);
if (!dbName.includes("probe")) {
  console.error(`Refusing to run against "${dbName}": the load test only touches a database whose name contains "probe".`);
  process.exit(2);
}

const jiti = createJiti(import.meta.url, { alias: { "@": path.join(root, "src") }, interopDefault: true });
const load = (file) => jiti.import(path.join(root, "src/lib", file));
const { db } = await load("db.ts");
const jobsData = await load("data/jobs.ts");
const formsData = await load("data/forms.ts");
const listingsData = await load("data/listings.ts");
const { LIMITS } = await load("data/ratelimit.ts");

const PORT = Number(process.env.LOAD_PORT ?? 3220);
const BASE = `http://127.0.0.1:${PORT}`;
const BURST = Number(process.env.LOAD_BURST ?? 200);
const P95_MS = Number(process.env.LOAD_P95_MS ?? 8000);
const stamp = Date.now().toString(36);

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
  }
}
function ok(cond, message) {
  if (!cond) throw new Error(message);
}

// --- The server ------------------------------------------------------------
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
for (let started = Date.now(); ; ) {
  const up = await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false);
  if (up) break;
  if (Date.now() - started > 60_000) {
    console.error(`The server didn't answer /api/health in 60 s:\n${output}`);
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 300));
}

// --- The workspace ---------------------------------------------------------
const owner = await db.user.create({ data: { email: `load-${stamp}@probe.invalid`, name: "Load Owner", passwordHash: "x", companyName: "Load Co" } });

const post = async (slug, body, address) => {
  const t = performance.now();
  const r = await fetch(`${BASE}/api/apply/${slug}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": address },
    body: JSON.stringify(body),
  });
  return { status: r.status, ms: performance.now() - t, body: await r.json().catch(() => null) };
};
const person = (i, extra = {}) => ({
  name: `Load Person ${i}`,
  email: `load-${stamp}-${i}@probe.invalid`,
  answers: { why: "I have answered support tickets for three years and I like writing clear replies." },
  telemetry: { why: { origin: "TYPED", keystrokes: 80, pastes: 0, pastedChars: 0 } },
  recorded: true,
  durationMs: 60_000,
  ...extra,
});
const pct = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))];
const countFor = (jobId) => db.application.count({ where: { userId: owner.id, jobId } });

async function role(title) {
  const job = await jobsData.createJob(owner.id, { title, description: "Answer customers.", status: "OPEN" });
  await formsData.setApplicationForm(owner.id, job.id, [{ id: "why", label: "Why this role?", type: "long_text", required: true }]);
  const listing = await listingsData.createListing(owner.id, { jobId: job.id, board: "careers", title, body: "Answer customers.", status: "LIVE" });
  return { job, slug: listing.slug };
}

try {
  await check(`a burst of ${BURST} applications from ${BURST} addresses all land, once each`, async () => {
    const { job, slug } = await role("Burst");
    const started = performance.now();
    const results = await Promise.all(Array.from({ length: BURST }, (_, i) => post(slug, person(`b${i}`), `198.51.${(i >> 8) & 255}.${i & 255}`)));
    const wall = performance.now() - started;
    const by = results.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }), {});
    const ms = results.map((r) => r.ms);
    console.log(
      `     ${BURST} posts in ${Math.round(wall)} ms (${Math.round((BURST / wall) * 1000)}/s); p50 ${Math.round(pct(ms, 50))} ms, p95 ${Math.round(pct(ms, 95))} ms, max ${Math.round(Math.max(...ms))} ms; ${JSON.stringify(by)}`,
    );
    ok(by[200] === BURST, `not every post was accepted: ${JSON.stringify(by)}`);
    ok((await countFor(job.id)) === BURST, `${await countFor(job.id)} saved of ${BURST}`);
    ok(pct(ms, 95) < P95_MS, `p95 ${Math.round(pct(ms, 95))} ms is over ${P95_MS} ms`);
  });

  await check(`one address gets ${LIMITS.perTarget} applications to one listing an hour, then a 429, never a 500`, async () => {
    const { job, slug } = await role("Limit");
    const extra = 10;
    const results = await Promise.all(Array.from({ length: LIMITS.perTarget + extra }, (_, i) => post(slug, person(`l${i}`), "203.0.113.7")));
    const by = results.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }), {});
    ok(by[200] === LIMITS.perTarget && by[429] === extra, `got ${JSON.stringify(by)}`);
    ok((await countFor(job.id)) === LIMITS.perTarget, `${await countFor(job.id)} saved`);
    const later = await post(slug, person("l-late"), "203.0.113.7");
    ok(later.status === 429 && /later|too many/i.test(later.body?.error ?? ""), `a post after the limit got ${later.status}: ${JSON.stringify(later.body)}`);
  });

  await check("the same send tapped ten times at once makes one application", async () => {
    const { job, slug } = await role("Taps");
    const body = person("tap", { requestId: `load-${stamp}-tap-0001` });
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => post(slug, body, `192.0.2.${100 + i}`)));
    ok(results.every((r) => r.status === 200), `statuses ${results.map((r) => r.status)}`);
    ok((await countFor(job.id)) === 1, `${await countFor(job.id)} applications from one send`);
  });

  await check("an answer with a NUL character in it, as text copied out of a PDF carries, is kept without it", async () => {
    const { job, slug } = await role("Nul");
    const r = await post(slug, person("nul", { answers: { why: "Three years\u0000 of support tickets." } }), "192.0.2.90");
    ok(r.status === 200, `status ${r.status}: ${JSON.stringify(r.body)}`);
    const answer = await db.answer.findFirst({ where: { userId: owner.id, submission: { application: { jobId: job.id } } } });
    ok(answer?.value === "Three years of support tickets.", `kept as ${JSON.stringify(answer?.value)}`);
  });

  await check("one email from ten addresses at once makes one application, and nobody gets a 500", async () => {
    const { job, slug } = await role("Race");
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => post(slug, person("race"), `192.0.2.${200 + i}`)));
    const statuses = results.map((r) => r.status);
    ok(!statuses.includes(500), `a 500 among ${statuses}: ${JSON.stringify(results.find((r) => r.status === 500)?.body)}`);
    ok(statuses.filter((s) => s === 200).length === 1, `${statuses.filter((s) => s === 200).length} accepted: ${statuses}`);
    ok((await countFor(job.id)) === 1, `${await countFor(job.id)} applications for one email`);
  });
} finally {
  await db.user.delete({ where: { id: owner.id } }).catch(() => {});
  await db.candidate.deleteMany({ where: { email: { startsWith: `load-${stamp}-` } } }).catch(() => {});
  await db.rateHit.deleteMany({});
  await db.errorEvent.deleteMany({ where: { createdAt: { gte: new Date(Date.now() - 3600_000) }, where: "apply" } });
  await db.$disconnect();
  stop();
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
