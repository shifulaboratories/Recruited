// The pure rules, no database. Run with `npm run check` (Node 22.18+ loads the .ts directly).
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyOrigin, readTelemetry, styleSignals, styleLabel, timeOnAnswer, EMPTY_TELEMETRY } from "../src/lib/provenance.ts";
import { renderListing, toPlain, toHtml, lintListing, boardByKey, BOARDS } from "../src/lib/boards.ts";
import { QuestionsSchema, failedKnockouts, validateAnswer, normalizeAnswer, readQuestions, answerPoints, formPoints } from "../src/lib/forms.ts";
import { parseJson } from "../src/lib/json.ts";
import { mailtoLink, KIND_GUIDANCE, MESSAGE_KINDS, renderReceipt, DEFAULT_RECEIPT_BODY, DEFAULT_RECEIPT_SUBJECT } from "../src/lib/messages.ts";
import { parseCsv, parseCsvLines, mapColumns, guessBoard, rowsToApplicants } from "../src/lib/csv.ts";
import { panelView, offerChanges, readRatings, formatOfferPay, panelState, canSeeVerdict, ratingGrid } from "../src/lib/scorecards.ts";
import { payTransparencyWarning, offerBandWarning } from "../src/lib/pay.ts";
import { KitsSchema, parseKitText, kitText, kitFor } from "../src/lib/kits.ts";
import { readProbes, ProbesSchema } from "../src/lib/probes.ts";
import { checkReferenceAnswers, REFERENCE_QUESTIONS } from "../src/lib/references.ts";
import { bestListing, nextListingTest } from "../src/lib/listing-score.ts";
import { jobPostingLd, ldJson } from "../src/lib/job-posting.ts";
import { publicStatusOf, STATUS_COPY } from "../src/lib/applicant-status.ts";
import { privacyNotice, privacyNoticeIn, retentionSentence } from "../src/lib/privacy.ts";
import { cleanSurvey, shownCount, SURVEY } from "../src/lib/demographics.ts";
import { applyStrings, localError, asLang, LANGUAGES } from "../src/lib/apply-i18n.ts";
import { whereLine } from "../src/lib/place.ts";
import { STARTERS } from "../src/lib/starters.ts";
import { OWNER_TOOLS, SCOPED_TOOLS, toolAllowed, jobScope, MEMBER_ROLES } from "../src/lib/team.ts";
import { sections, pending, cut } from "./release.mjs";
import { readFileSync } from "node:fs";
import { shouldTick, IDLE_AFTER_MS } from "../src/lib/idle.ts";
import { monthlyEstimate } from "../src/lib/cost.ts";
import { signV4, amzDate } from "../src/lib/s3.ts";
import { interviewIcs, fold, escapeText, readableTime, nextMorning } from "../src/lib/ics.ts";
import { parseProfile } from "../src/lib/profile-parse.ts";
import { replyBody } from "../src/lib/reply-text.ts";
import { base32Decode, base32Encode, codeAt, verifyCode, newRecoveryCodes, normalizeRecoveryCode, otpauthUri } from "../src/lib/totp.ts";

const t = (o) => ({ ...EMPTY_TELEMETRY, ...o });

test("typed text is TYPED", () => {
  const r = classifyOrigin(t({ typedChars: 300, keystrokes: 300, typingMs: 60000 }), "x".repeat(290), true);
  assert.equal(r.origin, "TYPED");
  assert.equal(r.pastedShare, 0);
  assert.deepEqual(r.flags, []);
});

test("one big paste is PASTED, and a paste after leaving the page is flagged", () => {
  const r = classifyOrigin(t({ pastes: 1, pastedChars: 600, longestPaste: 600, typedChars: 4, awayCount: 1, awayMs: 45000, pasteAfterAway: 1 }), "x".repeat(600), true);
  assert.equal(r.origin, "PASTED");
  assert.ok(r.flags.includes("pasted_after_leaving_page"));
  assert.match(r.summary, /left the page once/);
});

test("half typed, half pasted is MIXED", () => {
  const r = classifyOrigin(t({ typedChars: 200, pastes: 1, pastedChars: 200 }), "x".repeat(400), true);
  assert.equal(r.origin, "MIXED");
  assert.equal(r.pastedShare, 0.5);
});

test("text with no input events is INJECTED", () => {
  const r = classifyOrigin(t({}), "Some text that arrived from nowhere.", true);
  assert.equal(r.origin, "INJECTED");
});

test("an auto-typer is not TYPED", () => {
  const r = classifyOrigin(t({ typedChars: 800, keystrokes: 800, typingMs: 8000 }), "x".repeat(800), true);
  assert.equal(r.origin, "INJECTED");
  assert.ok(r.flags.includes("typed_faster_than_a_person"));
});

test("no recording is UNKNOWN, never a guess", () => {
  assert.equal(classifyOrigin(t({}), "hello there", false).origin, "UNKNOWN");
});

test("telemetry from the browser is clamped and filled", () => {
  const r = readTelemetry({ typedChars: "12", pastedChars: -5, junk: 1, focusMs: 1e15 });
  assert.equal(r.typedChars, 12);
  assert.equal(r.pastedChars, 0);
  assert.equal(r.focusMs, 1e9);
  assert.equal(r.awayMs, 0);
});

test("style signals stay quiet on plain writing and say 'likely' when they fire", () => {
  const plain = styleSignals("I ran the support inbox at a dental clinic for two years. Mostly rescheduling, some billing questions. I used Zendesk and a shared Google Sheet for the callbacks, and I wrote the macros we used.");
  assert.equal(plain.score, 0);
  const gen = styleSignals(
    "Certainly! I am excited to apply. I am passionate about operations and I thrive in a fast-paced environment. Furthermore, I have a proven track record of streamlining workflows, and I am confident that my skills align with your needs. **Key strengths:** organisation, communication, and reliability.",
  );
  assert.ok(gen.score >= 0.5, `score ${gen.score}`);
  assert.equal(styleLabel(gen.score), "Likely written with AI");
  assert.match(styleLabel(0.3), /signs/);
});

test("time on a work sample reads as time in the box, and is absent without a recording", () => {
  assert.equal(timeOnAnswer({}), null);
  assert.equal(timeOnAnswer(null), null);
  const t = timeOnAnswer({ focusMs: 34 * 60_000, typingMs: 22 * 60_000, awayCount: 3, awayMs: 8 * 60_000 });
  assert.equal(t.inFieldMs, 34 * 60_000);
  assert.equal(t.summary, "34 minutes in the answer box, 22 minutes of it typing. Left the page 3 times (8 minutes away).");
  assert.equal(timeOnAnswer({ focusMs: 45_000 }).summary, "45 seconds in the answer box.");
  assert.doesNotMatch(t.summary, /cheat|fake|proof/i);
});

test("markdown renders to each board's format with the apply link", () => {
  const md = "Run our inbox.\n\n## What you'll do\n\n- Answer **tickets**\n- Book calls";
  const plain = renderListing("onlinejobs_ph", "Customer Support VA", md, "https://x.test/apply/abc");
  assert.equal(plain.format, "plain");
  assert.match(plain.body, /• Answer tickets/);
  assert.match(plain.body, /https:\/\/x\.test\/apply\/abc/);
  assert.deepEqual(plain.warnings, []);
  const html = renderListing("indeed", "Customer Support VA", md, "https://x.test/apply/abc");
  assert.match(html.body, /<ul><li>Answer <b>tickets<\/b><\/li>/);
  const upwork = renderListing("upwork", "Support VA", md, "https://x.test/apply/abc");
  assert.doesNotMatch(upwork.body, /x\.test/, "Upwork forbids external apply links");
});

test("html rendering escapes what applicants or assistants wrote", () => {
  assert.doesNotMatch(toHtml("<script>alert(1)</script> [x](javascript:alert(1))"), /<script>|href="javascript/);
});

test("listing lint catches what boards reject", () => {
  const b = boardByKey("indeed");
  assert.ok(lintListing(b, "URGENT HIRING VA", "x").some((w) => /capitals/.test(w)));
  assert.ok(lintListing(b, "VA $5/hr", "x").some((w) => /pay/.test(w)));
  assert.ok(lintListing(boardByKey("onlinejobs_ph"), "VA", "Pay is PHP 30,000 a month").some((w) => /wage/.test(w)));
  assert.equal(toPlain("1. one\n2. two"), "1. one\n2. two");
  assert.ok(BOARDS.every((x) => x.rules && x.craft && x.applyFlow));
});

test("forms: schema rules, knockouts and validation", () => {
  const ok = QuestionsSchema.safeParse([
    { id: "backup_power", label: "Do you have backup power?", type: "yes_no", required: true, knockout: { accept: ["Yes"] } },
    { id: "speed", label: "Download speed in Mbps", type: "number", knockout: { min: 25 } },
    { id: "why", label: "Why this role?", type: "long_text" },
  ]);
  assert.ok(ok.success);
  assert.ok(!QuestionsSchema.safeParse([{ id: "email", label: "Email", type: "email" }]).success, "email is built in");
  assert.ok(!QuestionsSchema.safeParse([{ id: "a", label: "A", type: "single_choice", options: ["x"] }]).success);
  const qs = ok.data;
  assert.equal(failedKnockouts(qs, { backup_power: "Yes", speed: "50" }).length, 0);
  const f = failedKnockouts(qs, { backup_power: "No", speed: "10" });
  assert.deepEqual(f.map((x) => x.questionId), ["backup_power", "speed"]);
  assert.equal(validateAnswer(qs[0], ""), "This one is required.");
  assert.equal(readQuestions([{ id: "x", label: "X", type: "nope" }, qs[2]]).length, 1);
});

test("forms: a link typed without https:// is kept as a link, and other text is left to validation", () => {
  const url = { id: "site", label: "Site", type: "url", required: false, help: "", options: [], accept: "image_or_pdf", brief: "", maxSeconds: 90 };
  assert.equal(normalizeAnswer(url, "linkedin.com/in/jane"), "https://linkedin.com/in/jane");
  assert.equal(normalizeAnswer(url, " www.jane.dev "), "https://www.jane.dev");
  assert.equal(normalizeAnswer(url, "https://jane.dev"), "https://jane.dev");
  assert.equal(normalizeAnswer(url, "javascript:alert(1)"), "javascript:alert(1)");
  assert.equal(normalizeAnswer(url, "my portfolio"), "my portfolio");
  assert.equal(validateAnswer(url, normalizeAnswer(url, "linkedin.com/in/jane")), null);
  assert.notEqual(validateAnswer(url, normalizeAnswer(url, "javascript:alert(1)")), null);
  assert.equal(normalizeAnswer({ ...url, type: "short_text" }, "jane.dev"), "jane.dev");
});

test("json: a NUL in any string is dropped, because Postgres can't store one", () => {
  const v = parseJson('{"a":"x\\u0000y","b":["\\u0000"],"c":{"d":"ok"},"n":1}');
  assert.deepEqual(v, { a: "xy", b: [""], c: { d: "ok" }, n: 1 });
});

import { sniffMime, accepts, cleanFilename } from "../src/lib/files.ts";

test("files: the type comes from the bytes, not the name", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const pdf = new TextEncoder().encode("%PDF-1.7 rest of file");
  const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
  assert.equal(sniffMime(png), "image/png");
  assert.equal(sniffMime(pdf), "application/pdf");
  assert.equal(sniffMime(html), null);
  assert.ok(accepts("image_or_pdf", "application/pdf"));
  assert.ok(!accepts("image", "application/pdf"));
  assert.equal(cleanFilename("../../etc/pass\"wd.png"), "pass_wd.png");
  assert.equal(cleanFilename(""), "file");
  const q = QuestionsSchema.parse([{ id: "setup_photo", label: "Your work setup", type: "file", accept: "image", required: true }]);
  assert.equal(q[0].accept, "image");
  assert.equal(QuestionsSchema.parse([{ id: "cv", label: "CV", type: "file" }])[0].accept, "image_or_pdf");
});

test("messages: mailto keeps the address readable and encodes the rest", () => {
  const m = mailtoLink("ana+jobs@example.com", "Next step & a form", "Hi Ana,\n\nLink: https://x.test/f/a?t=1&b=2");
  assert.ok(m.startsWith("mailto:ana%2Bjobs@example.com?subject=Next%20step%20%26%20a%20form&body="));
  assert.ok(m.includes("%0A%0ALink%3A%20https%3A%2F%2Fx.test%2Ff%2Fa%3Ft%3D1%26b%3D2"));
  assert.equal(mailtoLink("a@b.c", "", ""), "mailto:a@b.c");
});

test("messages: every kind has guidance, and a rejection never cites provenance", () => {
  for (const k of MESSAGE_KINDS) assert.ok(KIND_GUIDANCE[k].length > 0, k);
  assert.ok(KIND_GUIDANCE.REJECTION.some((g) => /provenance is not a reason/.test(g)));
  assert.ok(KIND_GUIDANCE.OFFER.some((g) => /Never fill a gap/.test(g)));
});

test("csv: quotes, embedded commas and newlines, BOM, CRLF and tabs", () => {
  const rows = parseCsv('\uFEFFName,Email,Note\r\n"Cruz, Lea",lea@x.co,"line one\nline ""two"""\r\n\r\n');
  assert.deepEqual(rows, [["Name", "Email", "Note"], ["Cruz, Lea", "lea@x.co", 'line one\nline "two"']]);
  assert.deepEqual(parseCsv("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]);
});

test("csv: LinkedIn-style headers map by alias, and the rest becomes a note", () => {
  const rows = parseCsv("First Name,Last Name,Email Address,Phone Number,Profile URL,Location\nAna,Villanueva,ANA@x.co,+63 900,https://linkedin.com/in/ana,Cebu\nBo,Lee,,,,\nCy,Tan,not-an-email,,,\nAna,V,ana@x.co,,,");
  const map = mapColumns(rows[0]);
  assert.deepEqual(map.email, ["Email Address"]);
  assert.equal(guessBoard(rows[0]), "linkedin");
  const out = rowsToApplicants(rows, map);
  assert.equal(out[0].name, "Ana Villanueva");
  assert.equal(out[0].email, "ana@x.co");
  assert.deepEqual(out[0].links, ["https://linkedin.com/in/ana"]);
  assert.deepEqual(out[0].extra, ["Location: Cebu"]);
  assert.equal(out[1].problem, "no email address");
  assert.match(out[2].problem, /isn't an email/);
  assert.equal(out[3].problem, "same email as an earlier row");
});

test("csv: a skipped row is reported on the line it sits on, past blank rows and quoted line breaks", () => {
  const text = 'Name,Email,Note\r\nAna,ana@x.co,"two\nlines"\r\n\r\nCy,not-an-email,\r\nBo,bo@x.co,';
  const lines = parseCsvLines(text);
  assert.deepEqual(lines.map((r) => r.line), [1, 2, 5, 6]);
  const rows = lines.map((r) => r.cells);
  const out = rowsToApplicants(rows, mapColumns(rows[0]), lines.map((r) => r.line));
  assert.deepEqual(out.map((r) => r.line), [2, 5, 6]);
  assert.match(out[1].problem, /isn't an email/);
});

test("csv: a named column beats the guess", () => {
  const map = mapColumns(["Candidate", "Contact", "Email"], { email: "contact" });
  assert.deepEqual(map.email, ["Contact"]);
  assert.deepEqual(map.name, ["Candidate"]);
});

test("scorecards: the panel view counts yes and no and flags a strong no", () => {
  const p = panelView([{ recommendation: "STRONG_YES" }, { recommendation: "YES" }, { recommendation: "STRONG_NO" }]);
  assert.deepEqual(p, { scorecards: 3, yes: 2, no: 1, strongNo: true, split: true });
  assert.equal(panelView([]).split, false);
  assert.deepEqual(readRatings([{ criterion: "Writing", score: 5 }]), []);
  assert.equal(readRatings([{ criterion: "Writing", score: 3 }])[0].note, "");
});

test("offers: changes between versions, and pay formatting", () => {
  const v1 = { payAmount: 35000, payCurrency: "PHP", payPeriod: "month", startDate: new Date("2026-12-01"), hours: "40", title: "Ops VA", terms: "", respondBy: null };
  assert.deepEqual(offerChanges(null, v1), []);
  assert.deepEqual(offerChanges(v1, { ...v1, payAmount: 40000, startDate: new Date("2026-12-01T00:00:00Z") }), ["payAmount"]);
  assert.equal(formatOfferPay(v1), "PHP 35,000 per month");
  assert.equal(formatOfferPay({ ...v1, payAmount: null }), "");
});

test("work samples and video answers: task and video questions parse with their own fields", () => {
  const qs = QuestionsSchema.parse([
    { id: "macro", label: "Write the reply", type: "task", brief: "A customer...", minutes: 30 },
    { id: "hello", label: "Say hello", type: "video" },
  ]);
  assert.equal(qs[0].minutes, 30);
  assert.equal(qs[1].maxSeconds, 90);
  assert.equal(validateAnswer(qs[1], ""), null);
  assert.throws(() => QuestionsSchema.parse([{ id: "v", label: "x", type: "video", maxSeconds: 900 }]));
});

test("probes: stored follow-up questions are read defensively", () => {
  assert.deepEqual(readProbes(null), []);
  const p = readProbes([{ question: "Walk me through the last angry customer you handled." }, { question: "short" }, "junk"]);
  assert.equal(p.length, 1);
  assert.equal(p[0].asked, false);
  assert.throws(() => ProbesSchema.parse(Array.from({ length: 13 }, () => ({ question: "A long enough question?" }))));
});

test("references: three answers required, the growth one optional", () => {
  const bad = checkReferenceAnswers({ context: "Manager for two years" });
  assert.ok(bad.errors.strengths && bad.errors.again && !bad.errors.growth);
  const ok = checkReferenceAnswers({ context: "x", strengths: "y", again: "z" });
  assert.deepEqual(ok.errors, {});
  assert.equal(ok.answers.length, REFERENCE_QUESTIONS.length);
});

test("listing score: judged on A-tier, cautious on small numbers", () => {
  const row = (id, applicants, A, qualified, cost = null) => ({ listingId: id, board: "linkedin", variant: id, applicants, qualified, tiers: { A }, costPerATier: cost });
  assert.equal(bestListing([row("A", 10, 1, 5)]), null);
  const b = bestListing([row("A", 30, 1, 10), row("B", 8, 3, 6)]);
  assert.equal(b.listingId, "B");
  assert.equal(b.confident, true);
  assert.equal(bestListing([row("A", 3, 1, 1, 60), row("B", 2, 1, 2, 30)]).listingId, "B");
  assert.equal(bestListing([row("A", 3, 1, 1, 60), row("B", 2, 1, 2, 30)]).confident, false);
});

test("next listing test: waits on small numbers, pauses a clear loser, then tests against the leader", () => {
  const row = (variant, applicants, A, cost, board = "linkedin", status = "LIVE") => ({ listingId: `${board}-${variant}`, board, variant, status, applicants, qualified: A, tiers: { A }, costPerATier: cost });
  // One listing with traffic and no rival on its board: a challenger.
  const lone = nextListingTest([row("A", 6, 1, null)], null);
  assert.equal(lone.action, "write_variant");
  assert.equal(lone.variant, "B");
  assert.equal(nextListingTest([row("A", 2, 0, null)], null), null);
  // A lead on small numbers: wait.
  const thin = [row("A", 3, 1, 60), row("B", 2, 1, 30)];
  assert.equal(nextListingTest(thin, bestListing(thin)).action, "wait");
  // B costs a third of A per A-tier on the same board: pause A.
  const clear = [row("A", 12, 1, 90), row("B", 9, 3, 30)];
  const pause = nextListingTest(clear, bestListing(clear));
  assert.equal(pause.action, "pause");
  assert.equal(pause.from.listingId, "linkedin-A");
  assert.match(pause.why, /3× as much/);
  // Close enough: the next letter on the leader's board, copied from the leader.
  const close = [row("A", 12, 2, 40), row("B", 9, 3, 30), row("A", 5, 0, null, "indeed", "DRAFT")];
  const next = nextListingTest(close, bestListing(close));
  assert.equal(next.action, "write_variant");
  assert.equal(next.from.listingId, "linkedin-B");
  assert.equal(next.variant, "C");
});

// --- JobPosting for Google for Jobs -------------------------------------------

const posting = {
  title: "Operations Virtual Assistant",
  descriptionHtml: "<p>Run the inbox</p>",
  postedAt: new Date("2026-11-19T10:00:00Z"),
  url: "https://app.example/apply/abc",
  company: "Acme",
  companyWebsite: "https://acme.example",
  location: "Philippines",
  workplace: "remote",
  employmentType: "full_time",
  salaryMin: 800,
  salaryMax: 1100,
  salaryCurrency: "USD",
  salaryPeriod: "month",
};

test("a remote job is TELECOMMUTE with the country as an applicant requirement", () => {
  const ld = jobPostingLd(posting);
  assert.equal(ld.jobLocationType, "TELECOMMUTE");
  assert.deepEqual(ld.applicantLocationRequirements, { "@type": "Country", name: "Philippines" });
  assert.equal(ld.jobLocation, undefined);
  assert.equal(ld.employmentType, "FULL_TIME");
  assert.equal(ld.datePosted, "2026-11-19");
  assert.deepEqual(ld.baseSalary.value, { "@type": "QuantitativeValue", minValue: 800, maxValue: 1100, unitText: "MONTH" });
});

test("an onsite job has a place, and missing pay is left out rather than guessed", () => {
  const ld = jobPostingLd({ ...posting, workplace: "onsite", location: "Manila", salaryMin: null, salaryMax: null });
  assert.equal(ld.jobLocationType, undefined);
  assert.equal(ld.jobLocation.address.addressLocality, "Manila");
  assert.equal(ld.baseSalary, undefined);
});

test("the JSON can't close its script tag", () => {
  const out = ldJson(jobPostingLd({ ...posting, descriptionHtml: "</script><script>alert(1)</script>" }));
  assert.ok(!out.includes("</script>"));
});

test("the receipt fills its four placeholders and leaves anything else alone", () => {
  const vars = { first_name: "Ana", job: "Bookkeeper", company: "Acme", sender: "Dana" };
  assert.equal(renderReceipt(DEFAULT_RECEIPT_SUBJECT, vars), "We have your application for Bookkeeper");
  const body = renderReceipt(DEFAULT_RECEIPT_BODY, vars);
  assert.match(body, /^Hi Ana,/);
  assert.match(body, /Bookkeeper at Acme/);
  assert.ok(body.endsWith("Dana"));
  assert.equal(renderReceipt("Hi {first_name}, {salary} {constructor}", vars), "Hi Ana, {salary} {constructor}");
});

test("the built-in receipt promises nothing", () => {
  assert.doesNotMatch(DEFAULT_RECEIPT_BODY + DEFAULT_RECEIPT_SUBJECT, /will (reply|respond|get back|be in touch)|within \d|days?\b/i);
});

test("a receipt line whose placeholder is empty is dropped whole", () => {
  const vars = { first_name: "Ana", job: "Bookkeeper", company: "Acme", sender: "Dana", status_link: "" };
  const body = renderReceipt(DEFAULT_RECEIPT_BODY, vars);
  assert.doesNotMatch(body, /here:/);
  assert.match(renderReceipt(DEFAULT_RECEIPT_BODY, { ...vars, status_link: "https://x.test/status/abc" }), /here: https:\/\/x\.test\/status\/abc/);
});

test("the status page never says closed before the applicant was told", () => {
  const s = (stage, jobStatus = "OPEN", rejectionSent = false) => publicStatusOf({ stage, jobStatus, rejectionSent });
  assert.equal(s("NEW"), "received");
  assert.equal(s("SCREEN"), "in_review");
  assert.equal(s("REJECTED"), "in_review");
  assert.equal(s("REJECTED", "OPEN", true), "closed");
  assert.equal(s("NEW", "CLOSED"), "closed");
  assert.equal(s("OFFER", "CLOSED"), "in_review");
  assert.equal(s("HIRED", "CLOSED"), "in_review");
  for (const c of Object.values(STATUS_COPY)) assert.doesNotMatch(c.text + c.title, /reject|tier|score|rank/i);
});

test("the privacy notice says who, how long and where to write", () => {
  assert.equal(retentionSentence(12), "They keep it for 1 year after this role closes, then it's deleted, unless they hire you.");
  assert.match(retentionSentence(24), /2 years/);
  assert.match(retentionSentence(6), /6 months/);
  assert.match(retentionSentence(0), /until they delete it/);
  const n = privacyNotice({ company: "Acme", retentionMonths: 12, contactEmail: "privacy@acme.test" });
  assert.match(n, /^Your application goes to Acme and no one else\./);
  assert.match(n, /email privacy@acme\.test\.$/);
  assert.match(privacyNotice({ company: "", retentionMonths: 12, contactEmail: "" }), /reply to any email they send you/);
});

test("roles: the owner gets everything, a recruiter all but the owner's, narrow roles only their lists", () => {
  for (const name of ["send_message", "invite_teammate", "list_jobs"]) assert.ok(toolAllowed("OWNER", name));
  for (const name of OWNER_TOOLS) assert.equal(toolAllowed("RECRUITER", name), false, name);
  assert.ok(toolAllowed("RECRUITER", "send_message"));
  for (const role of ["HIRING_MANAGER", "INTERVIEWER"]) {
    for (const name of SCOPED_TOOLS[role]) assert.ok(!OWNER_TOOLS.includes(name), `${role} gets owner tool ${name}`);
    for (const name of ["send_message", "save_message", "record_offer", "delete_applicant_data", "share_applicant"]) assert.equal(toolAllowed(role, name), false, `${role} gets ${name}`);
  }
  for (const name of SCOPED_TOOLS.INTERVIEWER) assert.ok(SCOPED_TOOLS.HIRING_MANAGER.includes(name), `an interviewer gets ${name} and a hiring manager doesn't`);
  assert.ok(!MEMBER_ROLES.includes("OWNER"));
});

test("jobScope narrows to the allowed jobs, and a job outside them matches nothing", () => {
  assert.deepEqual(jobScope(undefined, undefined), {});
  assert.deepEqual(jobScope("j1", undefined), { jobId: "j1" });
  assert.deepEqual(jobScope(undefined, ["j1", "j2"]), { jobId: { in: ["j1", "j2"] } });
  assert.deepEqual(jobScope("j2", ["j1", "j2"]), { jobId: { in: ["j2"] } });
  assert.deepEqual(jobScope("j3", ["j1"]), { jobId: { in: [] } });
});

test("a job's own steps fill in the stages they leave out, in stage order", async () => {
  const { checkSteps, effectiveSteps, stepOf, findStep, stepToSave } = await import("../src/lib/steps.ts");
  const r = checkSteps([{ label: "Trial task", stage: "SCREEN" }, { label: "Founder call", stage: "INTERVIEW" }, { label: "Phone screen", stage: "SCREEN" }]);
  assert.ok("steps" in r);
  assert.deepEqual(r.steps.map((s) => s.label), ["Trial task", "Phone screen", "Founder call"]);
  const all = effectiveSteps(r.steps);
  assert.deepEqual(all.map((s) => s.label), ["New", "Trial task", "Phone screen", "Founder call", "Offer", "Hired", "Not this time"]);
  // A missing or stale step falls back to the first step of the stage.
  assert.equal(stepOf({ stage: "SCREEN", step: null }, all).label, "Trial task");
  assert.equal(stepOf({ stage: "SCREEN", step: "gone" }, all).label, "Trial task");
  assert.equal(stepOf({ stage: "INTERVIEW", step: "trial-task" }, all).label, "Founder call");
  assert.equal(findStep(all, "phone SCREEN").id, "phone-screen");
  assert.equal(findStep(all, "offer").stage, "OFFER");
  assert.equal(stepToSave(findStep(all, "OFFER")), null);
  assert.equal(stepToSave(findStep(all, "Phone screen")), "phone-screen");
});

test("steps refuse duplicates, unknown stages, empty names and too many", async () => {
  const { checkSteps, MAX_STEPS } = await import("../src/lib/steps.ts");
  assert.ok("error" in checkSteps([{ label: "Call", stage: "SCREEN" }, { label: "call ", stage: "OFFER" }]));
  assert.ok("error" in checkSteps([{ label: "Call", stage: "LATER" }]));
  assert.ok("error" in checkSteps([{ label: "  ", stage: "SCREEN" }]));
  assert.ok("error" in checkSteps(Array.from({ length: MAX_STEPS + 1 }, (_, i) => ({ label: `S${i}`, stage: "SCREEN" }))));
  // A kept id survives a rename; a clashing slug gets a suffix.
  const r = checkSteps([{ id: "trial", label: "Paid trial", stage: "SCREEN" }, { label: "Trial", stage: "INTERVIEW" }]);
  assert.deepEqual(r.steps.map((s) => s.id), ["trial", "trial-2"]);
});

test("a bulk message refuses placeholders it can't fill", async () => {
  const { unknownPlaceholders, renderReceipt, BULK_KINDS } = await import("../src/lib/messages.ts");
  assert.deepEqual(unknownPlaceholders("Hi {first_name}, your call is at {time} on {time}."), ["time"]);
  assert.deepEqual(unknownPlaceholders("Hi {first_name}, thanks for applying for {job} at {company}. {status_link} {sender}"), []);
  assert.ok(!BULK_KINDS.includes("OFFER"));
  assert.equal(renderReceipt("Hi {first_name}.\nSee {status_link}\n{sender}", { first_name: "Ana", job: "", company: "", sender: "Dana", status_link: "" }), "Hi Ana.\nDana");
});

test("no tracked path starts with a variable that was undefined or null", async () => {
  // A screenshot once landed in undefined/careers.png, written to a path built from a missing variable.
  const { execFileSync } = await import("node:child_process");
  const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n");
  const bad = files.filter((f) => /(^|\/)(undefined|null|NaN)(\/|$|\.)/.test(f));
  assert.deepEqual(bad, []);
});

test("the workplace label is dropped when the location already says it", () => {
  assert.equal(whereLine("remote", "Remote, Philippines or Latin America"), "Remote, Philippines or Latin America");
  assert.equal(whereLine("remote", "Manila"), "Remote · Manila");
  assert.equal(whereLine("onsite", "On-site in Lisbon"), "On-site in Lisbon");
  assert.equal(whereLine("hybrid", ""), "Hybrid");
  assert.equal(whereLine("", "Cebu"), "Cebu");
});

test("every starter's form fits the question format, names real boards, and invents no pay or must-have", () => {
  assert.ok(STARTERS.length >= 5);
  for (const s of STARTERS) {
    const r = QuestionsSchema.safeParse(s.questions);
    assert.ok(r.success, `${s.key}: ${r.success ? "" : r.error.issues.map((i) => i.message).join("; ")}`);
    assert.ok(r.data.every((q) => !q.knockout), `${s.key} marks a must-have`);
    for (const b of s.boards) assert.ok(boardByKey(b), `${s.key} names board ${b}`);
    assert.doesNotMatch(s.description, /[$€£₱]\s?\d|\d+\s?(USD|PHP|per hour|an hour|\/h)/i, `${s.key} states pay`);
    assert.match(s.description, /Pay and hours[\s\S]*To be set\./, `${s.key} doesn't say pay is to be set`);
  }
});

test("authenticator codes match RFC 6238's SHA-1 vectors", () => {
  const key = Buffer.from("12345678901234567890");
  for (const [seconds, code] of [[59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"], [1234567890, "89005924"], [2000000000, "69279037"]])
    assert.equal(codeAt(key, Math.floor(seconds / 30), 8), code, `at ${seconds}s`);
  assert.deepEqual(base32Decode(base32Encode(key)), key);
});

test("a code works for its step and one either side, and only once", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  const now = 1_700_000_000_000;
  const step = Math.floor(now / 30000);
  assert.equal(verifyCode(secret, codeAt(secret, step), now), step);
  assert.equal(verifyCode(secret, codeAt(secret, step - 1), now), step - 1);
  assert.equal(verifyCode(secret, codeAt(secret, step - 3), now), null);
  assert.equal(verifyCode(secret, codeAt(secret, step), now, step), null, "a used step counts again");
  assert.equal(verifyCode(secret, "12345", now), null);
  assert.match(otpauthUri("Recruited", "a@b.c", secret), /^otpauth:\/\/totp\/Recruited%3Aa%40b\.c\?secret=/);
  const codes = newRecoveryCodes();
  assert.equal(new Set(codes).size, 10);
  assert.equal(normalizeRecoveryCode(codes[0].toUpperCase()), codes[0].replace("-", ""));
});

test("a release moves Unreleased under a dated heading, and the newest heading is package.json's version", () => {
  const log = "# Changelog\n\n## Unreleased\n\n- One.\n- Two.\n\n## 0.2.0 — 4 December 2026\n\n- Old.\n";
  assert.equal(pending(log), 2);
  const after = cut(log, "0.3.0", new Date(Date.UTC(2026, 11, 14)));
  assert.equal(pending(after), 0);
  const s = sections(after);
  assert.deepEqual(s.map((x) => x.version), [null, "0.3.0", "0.2.0"]);
  assert.equal(s[1].heading, "0.3.0 — 14 December 2026");
  assert.equal(s[1].body, "- One.\n- Two.");
  assert.throws(() => cut(after, "0.4.0"), /Nothing waits/);
  assert.throws(() => cut(log, "0.2.0"), /already has/);
  const real = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(sections(real).find((x) => x.version)?.version, pkg.version, "package.json's version isn't the changelog's newest release");
});

test("an interview invite is a valid VEVENT in UTC, escaped and folded", () => {
  const ics = interviewIcs({
    uid: "int_1@recruited.tools",
    start: new Date("2026-12-15T01:00:00Z"),
    durationMin: 45,
    title: "Screening call, Acme; ops",
    description: "With Ana.\nBring nothing.",
    location: "https://meet.example/abc",
    organizer: { name: 'Dana "D" Cruz', email: "dana@acme.test" },
    attendee: { name: "Ana", email: "ana@example.test" },
    method: "REQUEST",
    stamp: new Date("2026-12-14T00:00:00Z"),
  });
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n") && ics.endsWith("END:VCALENDAR\r\n"));
  assert.match(ics, /DTSTART:20261215T010000Z/);
  assert.match(ics, /DTEND:20261215T014500Z/);
  assert.match(ics, /METHOD:REQUEST/);
  assert.ok(ics.includes("SUMMARY:Screening call\\, Acme\; ops"));
  assert.ok(ics.includes("DESCRIPTION:With Ana.\\nBring nothing."));
  assert.ok(ics.includes('ORGANIZER;CN="Dana D Cruz":mailto:dana@acme.test'));
  assert.ok(!/[^\r]\n/.test(ics), "a bare newline");
  for (const line of ics.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, `a line over 75 octets: ${line}`);
  // No length falls back to a default rather than a zero-length event.
  assert.match(interviewIcs({ uid: "x", start: new Date("2026-12-15T01:00:00Z"), durationMin: 0, title: "t" }), /DTEND:20261215T013000Z/);
});

test("folding never splits a character, and escaping covers what TEXT can't hold", () => {
  const long = "DESCRIPTION:" + "é".repeat(80);
  const folded = fold(long);
  assert.equal(folded.replace(/\r\n /g, ""), long);
  for (const line of folded.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75);
  assert.equal(escapeText("a,b;c\\d\ne"), "a\\,b\;c\\\\d\\ne");
});

test("a time in an email is in the applicant's zone when known, and says UTC when not", () => {
  const at = new Date("2026-12-15T01:00:00Z");
  assert.equal(readableTime(at, "Asia/Manila", 30), "Tuesday, December 15, 9:00 AM to 9:30 AM (Asia/Manila)");
  assert.equal(readableTime(at, ""), "Tuesday, December 15, 1:00 AM (UTC)");
  assert.equal(readableTime(at, "Not/AZone"), "Tuesday, December 15, 1:00 AM (UTC)");
});

test("the S3 signer matches AWS's published Signature Version 4 example", () => {
  // "Example: GET Object" in the S3 API reference, Authenticating Requests (AWS Signature Version 4).
  const auth = signV4({
    method: "GET",
    path: "/test.txt",
    headers: {
      host: "examplebucket.s3.amazonaws.com",
      range: "bytes=0-9",
      "x-amz-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "x-amz-date": "20130524T000000Z",
    },
    region: "us-east-1",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  });
  assert.equal(
    auth,
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );
  assert.equal(amzDate(new Date(Date.UTC(2013, 4, 24))), "20130524T000000Z");
});

test("a pasted resume fills name, email, phone and links, and invents nothing", () => {
  const r = parseProfile(`MARIA SANTOS
Customer Support Lead | Manila, Philippines
maria.santos@example.com · +63 917 555 0142
linkedin.com/in/mariasantos · https://maria.dev/portfolio

Experience
2019 - 2024 Support lead at Acme`);
  assert.equal(r.name, "Maria Santos");
  assert.equal(r.email, "maria.santos@example.com");
  assert.equal(r.phone, "+63 917 555 0142");
  assert.deepEqual(r.links, ["https://linkedin.com/in/mariasantos", "https://maria.dev/portfolio"]);
  const empty = parseProfile("Experience\nI ran an inbox from 2019 to 2024.");
  assert.deepEqual(empty, { name: "", email: "", phone: "", links: [] });
});

test("a reply keeps what the applicant wrote and drops the history their mail client quoted", () => {
  const gmail = "Tuesday at 10 works for me.\n\nThanks,\nAna\n\nOn Mon, Dec 14, 2026 at 9:00 AM Dana Lee <dana@acme.com>\nwrote:\n> Does Tuesday work?\n> Dana";
  assert.equal(replyBody(gmail), "Tuesday at 10 works for me.\n\nThanks,\nAna");
  const oneLine = "Yes please.\r\nOn Mon, Dec 14, 2026, Dana <dana@acme.com> wrote:\r\n> Hi";
  assert.equal(replyBody(oneLine), "Yes please.");
  const outlook = "Sounds good.\n\nFrom: Dana Lee <dana@acme.com>\nSent: Monday, December 14, 2026 9:00 AM\nTo: Ana\nSubject: Interview";
  assert.equal(replyBody(outlook), "Sounds good.");
  assert.equal(replyBody("Inline > not a quote, and\n> this one is"), "Inline > not a quote, and");
  // Nothing but a quote: keep it all rather than file an empty reply.
  assert.equal(replyBody("> only quoted"), "> only quoted");
  assert.equal(replyBody("x".repeat(30_000)).length, 20_000);
});

test("send in the morning means 9:00 where the applicant is, today if it's still ahead, else tomorrow", () => {
  const now = new Date("2026-12-14T20:00:00Z"); // 4am Dec 15 in Manila, 3pm Dec 14 in New York
  assert.equal(nextMorning("Asia/Manila", now).toISOString(), "2026-12-15T01:00:00.000Z");
  assert.equal(nextMorning("America/New_York", now).toISOString(), "2026-12-15T14:00:00.000Z");
  assert.equal(nextMorning("", now).toISOString(), "2026-12-15T09:00:00.000Z");
  assert.equal(nextMorning("Not/AZone", now).toISOString(), "2026-12-15T09:00:00.000Z");
  // The night daylight saving starts in New York: 9am is EDT the next morning.
  assert.equal(nextMorning("America/New_York", new Date("2026-03-08T05:00:00Z")).toISOString(), "2026-03-08T13:00:00.000Z");
  // Five minutes before 9 is too close: tomorrow.
  assert.equal(nextMorning("UTC", new Date("2026-12-14T08:55:00Z")).toISOString(), "2026-12-15T09:00:00.000Z");
});

test("every apply-page language has every phrase, and server errors the form can show are translated", () => {
  const en = applyStrings("en");
  for (const lang of LANGUAGES) {
    const t = applyStrings(lang);
    for (const k of Object.keys(en)) assert.ok(k in t && t[k] !== "", `${lang} is missing ${k}`);
    for (const k of Object.keys(en.employment)) assert.ok(t.employment[k], `${lang} has no word for ${k}`);
    assert.equal(t.defaultNext.length, en.defaultNext.length);
    if (lang !== "en") {
      // Every message validateAnswer can return is covered, so a Spanish form never shows English for a field.
      const q = (type, extra = {}) => ({ id: "x", label: "x", type, required: true, help: "", options: ["a"], ...extra });
      const msgs = [validateAnswer(q("short_text"), ""), validateAnswer(q("email"), "nope"), validateAnswer(q("url"), "nope"), validateAnswer(q("number"), "x"), validateAnswer(q("yes_no"), "maybe"), validateAnswer(q("single_choice"), "b"), validateAnswer(q("multi_choice"), "b")];
      for (const m of msgs) assert.notEqual(localError(t, m), m, `${lang} doesn't translate "${m}"`);
    }
  }
  assert.equal(localError(applyStrings("es"), "Something only the server says."), "Something only the server says.");
  assert.equal(asLang("de"), "en");
  assert.equal(asLang("fil"), "fil");
});

test("the privacy notice says the same thing in each language, and English is unchanged", () => {
  const i = { company: "Acme", retentionMonths: 12, contactEmail: "privacy@acme.test" };
  assert.equal(privacyNoticeIn("en", i), privacyNotice(i));
  assert.match(privacyNoticeIn("es", i), /Acme.*1 año.*privacy@acme\.test/);
  assert.match(privacyNoticeIn("fil", i), /sa Acme.*1 taon.*privacy@acme\.test/);
  assert.match(privacyNoticeIn("es", { ...i, retentionMonths: 0, contactEmail: "" }), /hasta que la borren.*responde/);
  assert.match(privacyNoticeIn("fil", { ...i, company: "" }), /sa kumpanyang naghahanap/);
});

test("the voluntary survey keeps only known answers, lets every question be declined, and hides small groups", () => {
  assert.deepEqual(cleanSurvey({ gender: "woman", ethnicity: "made up", veteran: "decline", extra: "x" }), { gender: "woman", ethnicity: "", veteran: "decline", disability: "" });
  for (const q of SURVEY) assert.ok(q.options.some((o) => o.value === "decline"), `${q.key} can't be declined`);
  assert.equal(shownCount(0), 0);
  assert.equal(shownCount(4), "fewer than 5");
  assert.equal(shownCount(5), 5);
  assert.ok(OWNER_TOOLS.includes("demographics_report") && !toolAllowed("RECRUITER", "demographics_report"), "a recruiter can read the survey counts");
});


test("every starter ends on the pay and hours section the setup wizard replaces", () => {
  // launchRole (src/lib/data/starters.ts) swaps this section for what the person typed, or drops it,
  // so a live page never says "to be set". A starter that moves it would leave the words on a live page.
  for (const s of STARTERS) assert.match(s.description, /\n## Pay and hours\n\nTo be set\.\s*$/, s.key);
});

test("web push: RFC 8291's own example encrypts byte for byte, and a message round-trips", async () => {
  const { createECDH } = await import("node:crypto");
  const { encryptPayload, decryptPayload } = await import("../src/lib/webpush.ts");
  const as = createECDH("prime256v1");
  as.setPrivateKey(Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"));
  const out = encryptPayload(
    { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
    "When I grow up, I want to be a watermelon",
    { salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"), ecdh: as },
  );
  assert.equal(
    out.toString("base64url"),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const auth = Buffer.alloc(16, 7);
  const sealed = encryptPayload({ p256dh: ua.getPublicKey().toString("base64url"), auth: auth.toString("base64url") }, '{"title":"A tier"}');
  assert.equal(decryptPayload({ privateKey: ua.getPrivateKey(), publicKey: ua.getPublicKey(), auth }, sealed), '{"title":"A tier"}');
});

test("the loop goes quiet only when sleep when idle is on and nothing happened", () => {
  const now = 10 * IDLE_AFTER_MS;
  assert.equal(shouldTick({ sleepWhenIdle: null, last: 0 }, now), true, "before the setting is read it must tick");
  assert.equal(shouldTick({ sleepWhenIdle: false, last: 0 }, now), true);
  assert.equal(shouldTick({ sleepWhenIdle: true, last: now - 1000 }, now), true, "a recent request keeps it running");
  assert.equal(shouldTick({ sleepWhenIdle: true, last: now - IDLE_AFTER_MS }, now), false);
});

test("the monthly estimate prices memory and storage at Railway's rates", () => {
  assert.deepEqual(monthlyEstimate({ memoryBytes: 200e6, storedBytes: 1e9 }), { memory: 2, storage: 0.15, total: 2.15 });
  assert.equal(monthlyEstimate({ memoryBytes: 200e6, storedBytes: 0, awakeShare: 0.25 }).memory, 0.5);
});

test("pay transparency: a place whose law asks for a range is flagged without one, and nowhere else", () => {
  const w = (location, workplace = "onsite", salaryMin = null, salaryMax = null) => payTransparencyWarning({ location, workplace, salaryMin, salaryMax });
  for (const place of ["Denver, CO", "Seattle", "Berlin", "Toronto, ON", "Washington, DC", "New York, NY"]) assert.ok(w(place), `${place} wasn't flagged`);
  assert.ok(w("Remote", "remote"), "a remote job open to anywhere wasn't flagged");
  assert.ok(w("Remote, US", "remote"));
  for (const place of ["Manila, Philippines", "Acme Co. office, Manila", "Hi there", ""]) assert.equal(w(place), null, `${place} was flagged`);
  assert.equal(w("Remote (Philippines)", "remote"), null);
  assert.equal(w("Denver, CO", "onsite", 4000, 5000), null, "a full range was flagged");
  assert.ok(w("Denver, CO", "onsite", 4000, null), "half a range passed");
});

test("an offer outside the job's band warns, and only in the same currency and period", () => {
  const job = { salaryMin: 800, salaryMax: 1100, salaryCurrency: "USD", salaryPeriod: "month" };
  assert.match(offerBandWarning({ payAmount: 1200, payCurrency: "USD", payPeriod: "month" }, job), /over the top/);
  assert.match(offerBandWarning({ payAmount: 700, payCurrency: "USD", payPeriod: "month" }, job), /under/);
  assert.equal(offerBandWarning({ payAmount: 900, payCurrency: "USD", payPeriod: "month" }, job), null);
  assert.equal(offerBandWarning({ payAmount: 90000, payCurrency: "PHP", payPeriod: "month" }, job), null);
  assert.equal(offerBandWarning({ payAmount: 12000, payCurrency: "USD", payPeriod: "year" }, job), null);
});

test("interview kits: one per round, written and read back as plain text", () => {
  const text = "Round 1: Phone screen\n- Walk me through a project | Specifics\n- Why us?\n\nRound 2: Work sample\n- Talk us through it";
  const kits = parseKitText(text);
  assert.equal(kits.length, 2);
  assert.deepEqual(kits[0].questions[0], { question: "Walk me through a project", listenFor: "Specifics" });
  assert.equal(kitText(kits), text);
  assert.equal(kitFor(kits, 2).title, "Work sample");
  assert.equal(kitFor(kits, 3), null);
  assert.ok(!KitsSchema.safeParse([{ round: 1, title: "a", questions: [] }, { round: 1, title: "b", questions: [] }]).success, "two kits for one round were allowed");
});

test("points per answer: only on closed questions, the best matching range counts, and a form sums them", () => {
  const bad = QuestionsSchema.safeParse([{ id: "x", label: "Why?", type: "long_text", points: [{ answer: "Yes", points: 1 }] }]);
  assert.ok(!bad.success, "points on a free-text question were allowed");
  assert.ok(!QuestionsSchema.safeParse([{ id: "x", label: "Pick", type: "choice", options: ["A", "B"], points: [{ answer: "C", points: 1 }] }]).success, "points on an answer that isn't an option");
  const [yes, years, tools] = QuestionsSchema.parse([
    { id: "yes", label: "Used Shopify?", type: "yes_no", points: [{ answer: "Yes", points: 3 }] },
    { id: "years", label: "Years", type: "number", points: [{ min: 2, points: 2 }, { min: 5, points: 3 }] },
    { id: "tools", label: "Tools", type: "multi_choice", options: ["Zendesk", "Gorgias", "Excel"], points: [{ answer: "Zendesk", points: 2 }, { answer: "Gorgias", points: 2 }] },
  ]);
  assert.deepEqual(answerPoints(yes, "Yes"), { points: 3, max: 3 });
  assert.deepEqual(answerPoints(years, "6"), { points: 3, max: 3 });
  assert.deepEqual(answerPoints(years, "3"), { points: 2, max: 3 });
  assert.deepEqual(answerPoints(years, "lots"), { points: 0, max: 3 });
  assert.deepEqual(answerPoints(tools, "Zendesk\nGorgias"), { points: 4, max: 4 });
  assert.deepEqual(formPoints([yes, years, tools], { yes: "No", years: "5", tools: "Excel" }), { points: 3, max: 10 });
  assert.equal(formPoints(QuestionsSchema.parse([{ id: "a", label: "Why?", type: "long_text" }]), { a: "x" }), null);
});

test("a panel's verdicts stay sealed until every member and link has filed, except your own", () => {
  const cards = [{ memberId: "m1", interviewer: "Ana" }];
  let s = panelState(["m1", "m2"], cards, [{ interviewer: "Ext", used: false }], { m1: "Ana", m2: "Bo" });
  assert.ok(s.hasPanel && !s.complete && s.filed === 1 && s.expected === 3);
  assert.deepEqual(s.waitingOn.sort(), ["Bo", "Ext"]);
  assert.ok(canSeeVerdict(s, cards[0], "m1"), "you can't see your own card");
  assert.ok(!canSeeVerdict(s, cards[0], "m2"), "a panel member saw another's verdict early");
  s = panelState(["m1", "m2"], [...cards, { memberId: "m2", interviewer: "Bo" }], [{ interviewer: "Ext", used: true }]);
  assert.ok(s.complete && canSeeVerdict(s, cards[0], undefined));
  assert.ok(!panelState([], [], []).hasPanel, "no panel at all counts as a panel");
  const grid = ratingGrid([
    { interviewer: "Ana", ratings: [{ criterion: "Writing", score: 3 }] },
    { interviewer: "Bo", ratings: [{ criterion: "writing", score: 4 }, { criterion: "Speed", score: 2 }] },
  ]);
  assert.deepEqual(grid.map((r) => r.criterion), ["Writing", "Speed"]);
  assert.deepEqual(grid[1].scores, [{ interviewer: "Ana", score: null }, { interviewer: "Bo", score: 2 }]);
});

import { checkArgs, closest } from "../src/lib/mcp/args.ts";
import { withScreens, SCREEN_OF } from "../src/lib/mcp/screens.ts";

const MOVE = {
  properties: {
    application_id: { type: "string" },
    application_ids: { type: "array" },
    stage: { type: "string", enum: ["NEW", "SCREEN", "INTERVIEW", "OFFER", "HIRED", "REJECTED"] },
    step: { type: "string" },
  },
};

test("tool arguments: a camelCase name is renamed, a wrong one is named with what was meant", () => {
  assert.deepEqual(checkArgs("move_stage", MOVE, { applicationId: "a1", stage: "INTERVIEW" }).args, { application_id: "a1", stage: "INTERVIEW" });
  const bad = checkArgs("move_stage", MOVE, { app_id: "a1" });
  assert.match(bad.error, /move_stage has no argument app_id/);
  assert.match(bad.error, /It takes: application_id, application_ids, stage, step\./);
  assert.match(checkArgs("get_job", { properties: { job_id: { type: "string" } } }, { id: "j1" }).error, /id \(did you mean job_id\?\)/);
  assert.match(checkArgs("instance_health", { properties: {} }, { verbose: true }).error, /takes no arguments/);
  // Both spellings at once is ambiguous: refused rather than one silently winning.
  assert.ok(checkArgs("move_stage", MOVE, { application_id: "a1", applicationId: "a2" }).error);
  assert.deepEqual(checkArgs("list_jobs", { properties: {} }, undefined).args, {});
});

test("tool arguments: enums fold case, text booleans and numbers are read, anything else is refused with the choices", () => {
  assert.equal(checkArgs("move_stage", MOVE, { application_id: "a", stage: "Interview" }).args.stage, "INTERVIEW");
  const wrong = checkArgs("move_stage", MOVE, { application_id: "a", stage: "PHONE_SCREEN" });
  assert.match(wrong.error, /stage is one of NEW, SCREEN, INTERVIEW, OFFER, HIRED, REJECTED; "PHONE_SCREEN" isn't one of them/);
  const tier = { properties: { tier: { type: ["string", "null"], enum: ["A", "B", "C", null] } } };
  assert.equal(checkArgs("set_tier", tier, { tier: "b" }).args.tier, "B");
  assert.equal(checkArgs("set_tier", tier, { tier: null }).args.tier, null);
  assert.match(checkArgs("set_tier", tier, { tier: "D" }).error, /A, B, C, or null/);
  const dry = { properties: { dry_run: { type: "boolean" }, limit: { type: "number" } } };
  assert.deepEqual(checkArgs("t", dry, { dry_run: "false", limit: "25" }).args, { dry_run: false, limit: 25 });
  assert.equal(checkArgs("t", dry, { dry_run: "TRUE" }).args.dry_run, true);
  assert.match(checkArgs("t", dry, { dry_run: "yes please" }).error, /dry_run is true or false/);
  assert.equal(checkArgs("t", { properties: { kind: { type: "string", enum: ["SCREENING_INVITE"] } } }, { kind: "screening invite" }).args.kind, "SCREENING_INVITE");
});

test("tool names: the nearest one is suggested, and nothing when nothing is near", () => {
  const names = ["list_jobs", "get_job", "list_applications", "get_application", "move_stage"];
  assert.equal(closest("get_applicant", names), "get_application");
  assert.equal(closest("getJob", names), "get_job");
  assert.equal(closest("list_job", names), "list_jobs");
  assert.equal(closest("export_payroll", names), undefined);
});

test("screen links: jobs, applicants, lists and settings each point at their own page", () => {
  const B = "https://hire.test";
  assert.equal(withScreens("get_job", { job_id: "j1" }, { id: "j1" }, B).screen, `${B}/jobs/j1`);
  assert.deepEqual(withScreens("list_jobs", {}, [{ id: "j1" }, { id: "j2" }], B).map((j) => j.screen), [`${B}/jobs/j1`, `${B}/jobs/j2`]);
  assert.equal(withScreens("get_application", { application_id: "a1" }, { id: "a1" }, B).screen, `${B}/applications/a1`);
  assert.equal(withScreens("add_applicant", {}, { applicationId: "a9" }, B).screen, `${B}/applications/a9`);
  // A tool about one applicant or one job links to it from its arguments.
  assert.equal(withScreens("save_probes", { application_id: "a2" }, { probes: [] }, B).screen, `${B}/applications/a2`);
  assert.equal(withScreens("listing_report", { job_id: "j3" }, { listings: [] }, B).screen, `${B}/jobs/j3`);
  assert.equal(withScreens("update_listing", { listing_id: "l1" }, { id: "l1", jobId: "j4" }, B).screen, `${B}/jobs/j4`);
  // list_applications opens the same list on the Applicants screen, and each row its applicant.
  const listed = withScreens("list_applications", { job_id: "j1", stage: "new", qualified: true, search: "ana" }, { applications: [{ id: "a1" }], total: 1 }, B);
  assert.equal(listed.screen, `${B}/applications?job=j1&stage=NEW&q=ana&met=yes`);
  assert.equal(listed.applications[0].screen, `${B}/applications/a1`);
  // Interviews in a list link to their applicant; the tool's own answer to the interviews page.
  assert.equal(withScreens("list_interviews", {}, [{ id: "i1", applicationId: "a5" }], B)[0].screen, `${B}/applications/a5`);
  assert.equal(withScreens("record_scorecard", { interview_id: "i1" }, { id: "c1" }, B, true).screen, `${B}/interviews`);
  // Only an interviewer has that page: anyone else gets the applicant, or Jobs when the answer doesn't name one.
  assert.equal(withScreens("schedule_interview", { application_id: "a3" }, { id: "i2", applicationId: "a3" }, B).screen, `${B}/applications/a3`);
  assert.equal(withScreens("record_scorecard", { interview_id: "i1" }, { id: "c1" }, B).screen, `${B}/jobs`);
  assert.equal(withScreens("close_out_job", { job_id: "j1" }, { applicants: [{ applicationId: "a7" }] }, B).applicants[0].screen, `${B}/applications/a7`);
  assert.equal(withScreens("set_mailbox", {}, { connected: false }, B).screen, `${B}/settings?tab=mailbox`);
  assert.equal(withScreens("instance_health", {}, { ok: true }, B).screen, `${B}/settings?tab=health`);
  // A handler's own screen stands, and text or nothing comes back untouched.
  assert.equal(withScreens("send_message", { message_id: "m1" }, { screen: `${B}/applications/a1` }, B).screen, `${B}/applications/a1`);
  assert.equal(withScreens("get_board_guide", {}, { boards: [] }, B).screen, undefined);
  assert.equal(withScreens("get_job", {}, null, B), null);
  for (const path of Object.values(SCREEN_OF)) assert.match(path, /^\/(jobs|interviews|settings\?tab=(claude|company|mailbox|templates|team|account|advanced|health))$/);
});
