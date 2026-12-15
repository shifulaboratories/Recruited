# Decisions

Append-only. Newest at the bottom. A later entry supersedes an earlier one on the same subject.

## 2026-11-17 — The foundation

**Same stack and shape as Hired.** Next.js, Prisma, Postgres, a hand-written stateless MCP
transport, `userId` first in every data function, `DATABASE_URL` the only setting. A person
who has run Hired can run this.

**Provenance is two kinds of evidence, kept apart.** Origin comes from the browser's own
`beforeinput` input types (insertText, insertFromPaste, insertFromDrop,
insertReplacementText); growth with no event before it is "injected" (autofill, an
extension, a script). Typing faster than 25 characters a second over 150 characters counts
as injected, because auto-typers exist to beat paste detection; Playwright typing at 40 cps
was caught by it in testing. Style signals (stock phrases, chat-reply openers, markdown in a
form field, uniform sentence lengths, em dashes, lists of three) are a separate, weaker
score, labelled "likely written with AI" at 0.5 and above. The brand kit's rule: never
proof, never red. The form tells applicants what it records, and stores counts and timings,
not keystrokes.

**Boards are guides, not integrations.** No posting API is available to a small employer on
these boards without a partner agreement, so a listing is rendered for pasting and Claude
marks it live. Each listing has its own apply link, which is the attribution and makes an A/B
test free. Upwork forbids moving freelancers off-platform before a contract, so its listings
get no apply link and applicants are added with `add_applicant`.

**Knockouts mark, never reject.** `Application.qualified` is false when a must-have was
missed; the stage doesn't change.

## 2026-11-17 — Tiers: the assistant proposes, the person decides

William picked tiers and ranking as the next step. An application carries two tiers: the
person's decision (`tier`, set in the app or by telling Claude, through `set_tier`) and the
assistant's proposal (`proposedTier` with a reason and a rank, from `rank_applicants`). A
ranking never overwrites a decision; it returns which applicants already have one so the
assistant can say where it disagrees. Everywhere a single tier is needed, the decision wins
and the proposal stands in until there is one; `tierIsProposal` and the dashed chip say so,
and `listing_report` counts how many of its tier numbers are still proposals.

A reason of at least 15 characters is required per applicant, because an unexplained tier
is not something a person can check. Each ranking is one pass: applicants left out lose
their old rank but keep their proposed tier. Jobs gained a free-text `rubric` ("what makes
an A"), which `rank_applicants` follows and `review_applicants` asks for when it's empty.
The tool description repeats the provenance rule: it never moves anyone down on its own.

## 2026-11-17 — File questions keep their bytes in Postgres

OnlineJobs.ph screeners ask for a setup photo, a speed test and a typing test, and links to
them were a poor substitute. A `file` question takes one image or PDF up to 10 MB (25 MB a
submission). The bytes live in an `Upload` row under the answer, the call Hired's
Attachment made, so `DATABASE_URL` stays the only setting; every read names its columns and
only the download and `read_upload` select `data`. The type is sniffed from the first
bytes and the browser's claim is ignored, so an HTML file renamed .png is refused. Files are
served only to the signed-in owner, with nosniff and a sandbox CSP.

`read_upload` returns MCP image content rather than a link, because the owner-only URL is
useless to an assistant without a session, and seeing the screenshot is the point: Claude
can check "87 Mbps" against a 25 Mbps must-have. HEIC goes back as a document since clients
can't show it. Forms with files post multipart with the same JSON in a `payload` field;
forms without files still post JSON.

## 2026-11-17 — Messages are drafts and a record; the server never sends mail

Sending from Recruited would mean SMTP settings (breaking the one-variable rule) and mail
arriving from an address the applicant doesn't know. Instead a `Message` is a draft until
the person sends it from their own email, through their assistant's mail connector or the
app's Open in email (a mailto link; past 1,800 characters the app offers Copy, since mail
clients cut long mailto links), and is then marked SENT. A sent message can't be edited,
deleted or turned back into a draft, so the applicant's page is a true log of what they
were told and when.

Two tools rather than four: `prep_message` gathers what a message needs (the applicant's
personal screening links, whether each form is already filled in and which files it asks
for, what they were sent before) plus per-kind guidance from `src/lib/messages.ts`, and
`save_message` adds a draft or, with `message_id`, edits one or marks it sent. The guidance
carries the rules that matter most: never invent a time, pay figure or reason, and never
mention how an applicant's answers were typed or pasted in anything sent to them. The
server instructions add that nothing goes to an applicant without the person's approval.

## 2026-11-17 — Board imports match columns by header, preview by default

Indeed and LinkedIn both export applicants as CSV, but neither documents its headers and
both change them, so `src/lib/csv.ts` matches columns against aliases ("Email Address",
"E-mail", "Contact email") and joins first and last name when there's no full-name column.
When the email or name column can't be found, the error lists the headers, and the
assistant names the right one with `columns`. Every column that isn't a contact detail is
kept as a note on the applicant ("candidate location", "relevant experience"), because it's
what the board knew about them and there's nowhere better to put it.

`import_applicants` defaults to `dry_run: true`, as Hired's `import_resume` does: a bad
column guess on a thousand rows is expensive to undo. The real run goes through
`addApplicant` for each row, so an import follows the same rules as adding one person, and
people already in the job are reported, never added twice. The board is guessed from the
headers only to label `source` when no listing is given. Imported applicants have no
answers and so no provenance, which the tool description says.

## 2026-11-17 — Interviews, scorecards and offers are records; none of them decides

Four tools, not eight. `schedule_interview` adds a round or, with `interview_id`, changes
one (status included); `record_scorecard` adds one interviewer's verdict; `record_offer`
writes a new offer version or, with `offer_id`, changes only a version's status;
`list_interviews` answers "what's on this week" across jobs. `get_application` returns the
interviews, scorecards and offers, so there's no separate getter.

Offers are versions, as in Hired: terms left out carry over from the version before, a
counter is one field, and "nothing changed" is refused so versions mean something. A
status change edits the version in place, because it isn't a new term. A scorecard marks
its interview DONE, since a verdict means the conversation happened; that is the only
automatic change. Nothing moves an applicant's stage or tier: the panel summary
(yes/no counts, whether anyone said strong no, whether it's split) is shown, never acted on.

Times are stored in UTC. Tools take ISO 8601 with an offset; the page renders times in
the viewer's browser and its picker submits an ISO string with the viewer's offset, because
the server can't know the person's time zone. `prep_message` now returns the scheduled
rounds and the latest offer, so an invite or an offer email states only what was recorded.

## 2026-11-17 — Deploy the way Hired does: Nixpacks on Railway, Docker for everything else

`railway.json` builds with Nixpacks and only runs `npm run build` (Hired found that running
`npm ci` again there fails with EBUSY on the cache mount). The Dockerfile lives in
`docker/`, not the root, because Railway prefers a root Dockerfile over the configured
builder, and Hired's image never passed Railway's healthcheck. Unlike Hired's, the image
ships no browser, since nothing here renders a PDF; it only adds openssl for Prisma.

The base image is an `ARG` so a build can use a mirror when Docker Hub rate-limits, which
happened while testing this. A one-click Railway template has to be published from a
Railway account, so the repo carries the config and docs/DEPLOY.md the steps; publishing
the template is William's to do.

## 2026-11-17: The landing page reuses hired.tools' page system

site/styles.css and site/motion.js are copies of Hired's, retuned to Recruited's
tokens (primary, tiers, provenance) and with the 3D mark rebuilt for the person
glyph. Copied rather than shared because the two sites deploy separately and
Recruited has no dependency on Hired. Recruited-only rules sit at the bottom of
styles.css. No pricing and no waitlist on the page: there is no hosted plan and
no signup backend, so both CTAs go to the deploy guide and the repository.

## 2026-11-17: The app wears the landing page's look

William found the product "mid" and chose a visual rebuild over new features.
The app now uses the landing page's language: a grey canvas with white cards
lit by a rim-plus-shadow (`--rt-shadow-card`), segmented controls for stage,
tier and statuses, toned chips, and one-shot arrival animations (`.rise`,
`.draw`) that stop for reduced motion. New pieces: `src/components/ui.tsx`
(icons, headers, stats, empty states, avatars), `nav.tsx`, and `board.tsx`,
a drag-and-drop pipeline that calls the same `moveStage` action as the
applicant page. No data or tool changed. A true "replay" of how an answer was
written was considered and left out: the form promises counts and timings,
never keystrokes, and a replay would need the keystrokes.

## 2026-11-18: Twelve features, no new screens

William asked for all twelve ideas from the "make it better" list. They went
into the screens that exist, to keep the three-screen rule: the applicant page
gained Ask on the call, Share, References and booking state; the job page a
Close the loop card and a Leading badge; the jobs page a Today list; settings
the company profile and the sample workspace. Calls worth remembering:

- Work samples are a question type (`task`), not a new model or tool: they
  ride on screening forms and screening links, and their answers get
  provenance like any written answer.
- Video answers are stored in Postgres like files (40 MB each, 60 MB a
  submission) to keep DATABASE_URL the only setting. Browsers write WebM
  without a duration, so `RecordedVideo` nudges the player once to find it,
  and `/files/[id]` answers byte ranges (Safari won't play without them).
- Reference questions are fixed (four), so referees can be compared, and
  answers are plain text: provenance is for applicants' own answers only.
- Booking stores offered times on the Interview (`slots`, `bookToken`); the
  pick clears the slots in the same conditional write, so two picks can't both
  land. Times render after mount, in the viewer's zone.
- `close_out_job` never touches OFFER or HIRED and skips anyone with a
  REJECTION message, drafted or sent; the tool says to dry-run first.
- The shared applicant link is the one public page that shows answers, so it
  is off by default, cleared rather than hidden when turned off, and leaves out
  contact details, notes, messages and files.
- The sample workspace marks the Job and Candidates `sample`; wiping deletes
  only those and lets cascades take the rest.

## 2026-11-19 — The probe and the CI gate

- PR #9 merged whole after the probe passed against it (William's call on the
  roadmap's first open decision); splitting 3,800 lines would have cost more
  than it caught.
- `tools/probe.mjs` is ported from Hired's, loading src/ through jiti. Unlike
  Hired's, it keeps a set of the tools it called and fails when one in `TOOLS`
  has no case, so coverage can't quietly fall behind the array.
- The cross-workspace checks only count if the owner could make the same call:
  each crossing was run once as the owner while writing it, and three that
  failed on validation instead of the boundary were fixed. Keep that true when
  adding one.
- Recruited gets a CI gate where Hired has none, because the roadmap invites
  design partners and other contributors; Railway still deploys main directly.

## 2026-11-19 — Flood protection on the public pages

- Limits are counted in Postgres (`RateHit`), not memory, so they hold across
  restarts and replicas. The key is a SHA-256 of the address and the route, so
  the table can't be turned back into a list of who applied.
- 20 posts per address per form an hour, 60 across all forms. Loose on
  purpose: applicants on Philippine mobile networks share public addresses
  behind carrier NAT. The duplicate-email check does the fine work.
- The address is X-Real-IP, else the LAST X-Forwarded-For entry. The first
  entry is what the caller claims and a bot can rotate it.
- A filled honeypot gets a 200 and saves nothing, rather than an error, so a
  bot can't learn to skip it. No real person sees the field.
- A failed count lets the post through: losing an application is worse than
  letting a burst in.
- instrumentation.ts must keep its dynamic import inside the
  `NEXT_RUNTIME === "nodejs"` branch; after an early return Next still bundles
  it for edge and `npm run dev` breaks on node:crypto.

## 2026-11-19 — Password reset without mail

- Two ways to a reset link, because the server sends no mail: the connected
  assistant (`get_password_reset_link`, for the connection's own account
  only) and "Forgot your password?", which prints the link to the server log.
  The MCP token already reads everything in the workspace, so a link behind it
  grants nothing new.
- The forgot form answers the same whether or not the address has an
  account, and is rate limited with the public forms.
- Tokens are stored as SHA-256. The link is spent in the same conditional
  write that checks it, and a reset ends every session the account had.
- When connected mail lands (roadmap item 11), the forgot form should email
  the link too; the log stays as the fallback for a self-hoster with no mail.

## 2026-11-19 — Turnstile, and where settings live

- Instance configuration goes in a `Setting` table (key, value), changed by
  the owner from Settings or by tool, never by an environment variable. The
  first use is Turnstile's two keys. Secrets are written and never read back
  out to a page or a tool.
- Turnstile guards the open apply page only. Screening, reference and booking
  links are personal tokens, and asking a referee to solve a check is rude.
- Turnstile fails open when Cloudflare is unreachable, like the rate limit:
  someone else's outage shouldn't cost a real application.
- The probe uses Cloudflare's published test keys (1x… always passes, 2x…
  always fails), so CI checks the real siteverify call.

## 2026-11-19 — Backups and the error log

- Compose gets a `backup` service (the postgres image running pg_dump once a
  day into ./backups, keeping 14), not a cron on the host, so it works with
  the one command self-hosters already run. A dump and restore round trip
  was checked with pg_dump and pg_restore 16.
- Railway backups are a setting on the Postgres service, not something the
  app can turn on; DEPLOY.md points at the Backups tab.
- Caught errors go to `ErrorEvent` through `recordError`, which still writes
  the console line and never throws. Messages are cut to 500 characters.
  They can carry fragments of whatever failed, which is why only the owner
  reads them and only through `instance_health`.
- No screen for health yet: it's a question you ask Claude when something
  breaks. Add one if real use asks for it.

## 2026-11-19 — Careers page and JobPosting

- The careers page is a board (`careers`), not a new model: each job reaches
  it through a listing like any board, so attribution, split tests and
  listing_report keep working, and "careers page" shows up as a source.
- Only a LIVE careers listing's apply page is indexable and carries
  JobPosting. Every other apply link stays noindex, so Google never sees one
  job five times and per-board attribution isn't polluted by search traffic.
- The careers address is a slug on User, unique per instance, set by the
  person. No default: a page shouldn't go public until someone names it.
- JobPosting leaves out anything not entered (no pay range, no baseSalary)
  rather than guessing, in line with the no-fabrication rule.

## 2026-11-19 — Mail goes from the person's own mailbox; only the receipt goes by itself

William chose "your mailbox over SMTP first: receipts automatic, everything else waits for
a yes". This supersedes "the server never sends mail" from 17 Nov in one respect: once a
person connects their own mailbox, Recruited sends from it. It still never sends as
itself, which is what that entry protected.

- SMTP rather than Gmail and Microsoft OAuth first: it covers both (with an app password)
  and every other host, needs no OAuth client registered per instance, and keeps
  `DATABASE_URL` the only variable, since the settings live in the `Mailbox` row. OAuth can
  come later as another way to fill the same row.
- nodemailer for the wire, pinned to 10.3.x (not the newest release, which was days old).
  Hand-writing SMTP with STARTTLS and AUTH is where bugs live.
- The receipt is the only automatic message. It states a fact and promises nothing, and
  the rules test fails if the built-in wording promises a reply or a timeline. It goes
  after the response with `after()`, so a slow or broken mail server never reaches the
  applicant; a receipt that can't go stays as a draft with the reason, which the daily
  brief shows. One per application.
- Where Hired makes approval a click no tool can make, Recruited lets `send_message` send
  after the person says send in the conversation, because running hiring from a
  conversation is the product, and the roadmap item was "a send tool that asks first". Its
  description says loudly that approval means this exact draft. What limits the damage
  of a wrong call: it only sends saved drafts, only to the address on the applicant's row
  (no argument takes an address), and at most 150 a day per workspace, receipts included.
- `security: "none"` exists for a relay on the same private network, and is what lets the
  probe run against its own fake SMTP server. The probe covers sign-in before save, the
  password never coming back, one receipt per application, receipts off, send once, a
  refusing server, the daily limit, no mailbox, and the cross-workspace refusal.

## 2026-11-19 — The applicant status page follows what they were told, not the stage

`/status/<token>` reuses the application's screen token, which already sits in every
screening link the applicant has, rather than minting a second secret. It has three states.
The one rule that matters: a stage is the team's working state, and a message is what the
applicant was told. So REJECTED reads "under review" until a REJECTION message is SENT,
and a screening form shows as waiting only after a SCREENING_INVITE was sent. Otherwise
moving someone on the board would tell them before the email did. OFFER and HIRED never
read closed, even after the job closes, because those people hear directly.

The receipt links to the page. The link's origin is `Mailbox.siteUrl`, recorded whenever
the signed-in person saves mailbox settings, and never comes from the applicant's request:
the apply POST's Host and X-Forwarded-Host are theirs to forge, and a receipt is mail from
the person's own account. Checked on the dev server: a POST with
`X-Forwarded-Host: evil.example` still produced a localhost link.

## 2026-11-19 — Applicant data rights: a notice, a clock, an export, a delete

- A notice, not a checkbox. Hiring rests on the employer's legitimate interest more often
  than on consent, and a checkbox adds friction without adding a right. The notice says
  who gets the application, how long it's kept and where to write, and the retention
  sentence is generated from the same setting the sweep enforces (`src/lib/privacy.ts`),
  so it can't drift from what happens.
- The clock starts at `Job.closedAt`, a new column. `updatedAt` would have restarted
  whenever someone edited a closed job. Existing closed jobs were backfilled from
  `updatedAt`, which only errs toward keeping data longer. Reopening a job stops the
  clock.
- The sweep is the one thing that deletes without being asked each time. The person
  chose the period, the default is 12 months, hires are never swept, and `daily_brief`
  shows what goes in the next 30 days. It runs from `instrumentation.ts`, a minute
  after start and then daily. It is idempotent, so replicas or restarts do no harm.
- Export and delete read archived rows on purpose: archiving keeps data in the database,
  and a data request covers what is stored, not what is shown. CLAUDE.md invariant 8 now
  names this file as the exception. The export leaves out referees' own contact details
  (theirs, not the applicant's) and keeps notes and scorecards (about the applicant), and
  it says so, so the person reads it before sending.
- `delete_applicant_data` defaults to a dry run. The app asks the person to type the
  applicant's name.

## 2026-11-19 — The tool-choice eval, ported from Hired, without its parser or the SDK

`tools/eval-tool-choice.mjs` loads `tools.ts` and `handler.ts` through jiti, as the probe
does. Prisma doesn't connect until a query runs, so a placeholder `DATABASE_URL` is enough.
Hired reads tools.ts as text because its tools file can't be imported without a
database; Recruited's can, so there is no parallel copy of the tool array or of the
server instructions to drift. `instructions()` in handler.ts is exported for this.

It calls the Messages API with fetch rather than adding `@anthropic-ai/sdk`. Everything
here sits in `dependencies`, which ship in the image, for a script the app never runs.

The 26 cases target the traps that cost the most in an ATS: anything that sends, deletes or
replaces. `npm run check` runs it with `--check`, which validates the cases for free and
fails if one names a tool that no longer exists. No scored run yet: this session had no
API key. Record the first score here when there is one.

## 2026-11-19 — Interviewers score by link, blind to each other

Roadmap item 21 is useful under every answer to the workspaces question, so it went first.
A `ScorecardLink` is per interviewer, per interview, and works once. It is spent with a
conditional update, so two racing posts can't write two cards. The page shows the
applicant's name, the interview and the job's rubric. It never shows the answers, the tier
or other interviewers' verdicts, because a scorecard written after reading someone else's
anchors on it. If an interviewer needs the answers, the person can give them the
`/s/` share link, which was built for that. The scorecard is written through
`addScorecard` like any other, with `writtenBy: "link"`, so it marks the interview DONE
and feeds the panel view.

## 2026-11-20 — Teams: the workspace is the owner's account, and a seat says how much of it

William chose "yes, build workspaces with roles" on 19 Nov, reversing the one-person
stance borrowed from Hired. Roadmap items 19 and 20.

The shape keeps every existing guarantee. Content rows still carry `userId`, and it is
still the first argument of every data function; it now means the workspace, which is
its owner's account id. A teammate is a separate `User` with a `Membership` pointing at
that workspace. Nothing migrated: an existing account is the owner of its workspace.
The alternative, a `Workspace` model with every row re-keyed to it, would have touched
every model and every query for no gain a small team would notice.

`seatFor` turns the signed-in or connected person into a `Seat`: the workspace id plus a
role. Narrow roles are enforced at the two doors, not inside the ~60 data functions:

- the tool or action has to be one the role gets (`toolAllowed`; tools a role doesn't get
  are hidden from tools/list, as Hired hides admin tools), and
- every `job_id`, `application_id`, `interview_id` and `upload_id` goes through `reach`
  before anything runs. The handler does this by argument name, so a narrow role's tools
  must take only those kinds of id. That's why `SCOPED_TOOLS` is short and explicit.

Four fixed roles, never custom permissions. Recruiter: all hiring work. Hiring manager:
only `Membership.jobIds`, and no messages or offers. Interviewer: only interviews whose
`memberIds` include them; `get_application` gives them the answers without anyone's
verdict, tier, notes or the applicant's contact details, and `record_scorecard` writes
under their own name whatever the assistant passes. In the app an interviewer gets one
page, "Your interviews", and its button mints their own `/score/` link, reusing the
blind scorecard page from item 21 rather than building a second form.

Invites are one-time links, like reset links: only the hash is stored, 7 days, spent in
a conditional write. Nothing is emailed: the server still sends no mail of its own.
An address that already has an account on the instance can't be invited, because an
account belongs to at most one workspace; a person in two teams uses two addresses.
Removing a teammate deletes their account, which ends their sessions and connections at
once. The workspace's rows were never theirs, so nothing else goes.

Each teammate's MCP connection is their own (`Connection.userId` is the person), which
is item 20: the connection acts as them, with their role, and `get_password_reset_link`
resets their account, not the owner's.

The mailbox stays one per workspace, connected by the owner. A recruiter's Send goes out
from it. Per-person mailboxes can come later if a team asks; the send rules don't change.
Prompts are hidden from narrow roles, because each one composes tools they don't have.

## 2026-11-23 — A job's own stages sit inside the six fixed ones

Roadmap item 22. Teams name their own steps ("Phone screen", "Trial task", "Founder
call"), but the six stages carry meaning the rest of the app depends on: the applicant's
status page says closed only from REJECTED, close-out moves people there, the brief looks
for SCREEN without a screening form, and reports will count by stage. So a step is a
label inside a stage, not a replacement for it: `Job.steps` is `[{ id, label, stage }]`
and `Application.step` names one, with `stage` always set alongside. Nothing that reads
`stage` had to change.

A stage with no step of its own shows under its usual name, so every job always has a
column for every stage and HIRED and REJECTED can't be configured away. An application
whose step was removed, or whose stage changed without a step, shows on the first step of
its stage; every raw stage write (re-applying, close-out) sets `step` to null for that
reason. Custom ids are lowercase slugs and default ids are the stage names, so they can't
collide, and `move_stage`'s `step` accepts either, or the step's name in any case.

No new tool: `update_job` gained `stages`, which replaces the list (the description says
read `get_job` first and send ids back, and an eval case guards the trap), and
`move_stage` gained `step`. Per-stage automations (send this form when someone reaches
"Trial task") are a later item; the step id is what they'd key on.

## 2026-11-23 — Bulk move and bulk message: lists on the tools that exist, one new tool for drafting

Roadmap item 23. Moving many is `move_stage` with `application_ids`, not a new tool: same
verb, same rules, and the handler runs `reach` on every id in the list, so a hiring
manager can bulk move only their own job's applicants. It's all or none: every target is
resolved before anything is written, so "Trial task" missing from one job moves nobody.

Messaging many needs one new tool, `draft_messages`, because the work is different from
`save_message`: one text, filled in per person. Only placeholders the server can fill
truthfully are allowed ({first_name}, {job}, {company}, {sender}, {status_link},
{screening_link}); anything else ({time}, {reason}) is refused rather than left as braces
or guessed, which is the no-fabrication rule applied to templates. {screening_link}
refuses a job with zero or several screening forms instead of picking one. Offers are
refused: they state one person's terms. It defaults to a dry run and skips anyone with an
unsent draft of the same kind, so a retried call doesn't double up.

Sending stays a separate step: `send_message` takes `message_ids`. The daily cap is
checked for the whole batch before the first send, so a batch never stops halfway on the
cap; a single failure (already sent, a server refusal) is reported per message and the
rest still go. In the app, the Applicants page's bar saves the drafts first and offers
"Send all N" as a second press. Server actions now also check the role's tool list
(`seated({ tool })`), which closed a gap where an interviewer's session could have moved
an applicant they were interviewing through the old stage action.

## 2026-12-04 — Hardening from the improvement plan: sign-in limit, hashed tokens, headers, health

Wave 1 of the 3 December improvement plan, security and hosting half.

Sign-in is limited on FAILED attempts only: 10 an hour for one address and one email, 30
an hour for one address across emails. Not per email alone, because then anyone could lock
the owner out by failing on their address from anywhere; the passwords are long and
generated, so a distributed guess against one account isn't the threat worth that cost.
Counted in RateHit like the public forms, under their own keys, so a burst of applications
from a shared carrier-NAT address doesn't eat anyone's sign-in tries.

Session and MCP connection tokens are now stored as SHA-256, as reset links and invites
already were, hashed in place by the migration so nobody is signed out or has to
reconnect. The cost is the one Hired never paid: Settings can show the connection URL
only when it's made. It shows the last four characters after that, and "Make a new URL"
hands the new one back once. That's how every API key works and a leaked backup is no
longer a key to every workspace, which was the point.

Security headers come from next.config.ts, not a middleware. The CSP keeps
'unsafe-inline' for scripts because Next's bootstrap is inline and nonces need a
middleware on every page; what it does stop is script from elsewhere, framing and
plugins. Camera and microphone are allowed on /apply/ and /f/ only. Files that aren't
pictures, audio or video download instead of opening.

/api/health answers 200 when the database does and reports pending migrations without
failing, since the start command applies them before the server listens. Railway and
Compose check it instead of /login, which never touched the database. Node 22 everywhere:
Node 20 stopped getting security fixes on 30 April 2026.

The probe had fixed interview dates in early December 2026 that expired on the 3rd; they
are now days from now.

## 2026-12-04 — A setup screen instead of a password in the log

William chose it on 4 Dec. A fresh instance sends every page to /setup, which makes the
owner from what they type (name, email, password, company, public address, retention,
sample) and signs them in. It asks for a one-time code the server prints at boot, stored
only as a hash and replaced on every start until setup is done, so a stranger can't
claim a fresh public instance first. The plan had localhost skip the code; the app can't
tell a real localhost request from one with a forged Host header, so only `npm run dev`
skips it. completeSetup runs in a serializable transaction that refuses once anyone
exists, so two people racing can't both become owner. Hired still prints a password;
it may want the same.

The public address is a Setting (`instance.publicUrl`), asked at setup and editable in
Settings and through update_company's public_address (owner only, not a new tool). Every
link that leaves the app comes from it when set, including receipts and the MCP URL, and
from the request only when it isn't. A listing can't go LIVE until the company has a
name: the apply page leads with it.

Settings is one nav item with six tabs, each its own query string so the checklist can
link to the right one. Advanced carries a health card built from instance_health.
ActionForm now submits by hand rather than through `action=`, because React clears a form
after its action runs and an error used to wipe what the person typed; it still clears
after a save that worked.

## 2026-12-04 — Getting-started checklist and Open in Claude

The checklist on Jobs ticks each step from what's in the database (a company name, a
connection Claude has used, a LIVE listing on a non-sample job, a mailbox, a teammate or
invite), never from a record of clicks, so doing a step through Claude ticks it too.
Owners only; hiding it is a per-person display preference (`User.checklistDismissedAt`)
with no tool, per the UI-native exception.

Every sentence the app suggests saying to Claude now has Copy and Open in Claude, which
opens claude.ai/new with the prompt filled in. Where this person's Claude has never used
a connection, it adds a link to connect first. Empty states that aren't a prompt ("the
owner chooses which jobs you see") take `note` instead of `ask`.

## 2026-12-04 — A published, two-stage, non-root image

The image is now two stages: the first builds Next's standalone server, the second keeps
that server, its static files, the Prisma client and engines, the migrations and a
separately installed Prisma CLI (in /opt/prisma, at the app's own version) to apply them.
It runs as `node` and has a HEALTHCHECK on /api/health. Measured locally: about 800 MB
uncompressed, down from the one-stage image's node_modules alone at 808 MB plus .next
and the base. The standalone output is switched on only by STANDALONE=1 in the
Dockerfile, so Railway's Nixpacks build and `npm start` keep the ordinary server.

`.github/workflows/image.yml` builds amd64 and arm64 on every push to main and every v*
tag and pushes to ghcr.io/shifulaboratories/recruited, after starting the amd64 build
against an empty Postgres and checking /api/health, the setup code in the log and /setup.
Until the first v* tag, :latest follows main so compose has something to pull; after it,
:latest is the newest release. docker-compose.yml now pulls the image rather than building,
with `build:` left commented for anyone who wants it.

Building the image needs the sign-in page to be dynamic: it now asks the database whether
setup is done, and a build with no database can't prerender that.

## 2026-12-04 — Browser tests in the gate

`npm run browser` (tools/browser.mjs) drives Chromium against the production build on a
probe database: setup with a wrong then a right code, an answer typed and one pasted on
the apply page (recorded TYPED and PASTED), a refused second application, sign-in and
every Settings tab, and no console errors. It starts the server itself and reads the
setup code from its output, so it needs an instance with nobody on it; the gate runs it
after the probe, which deletes what it made. Playwright is the one devDependency: only
the tests use it, and the reason everything else sits in dependencies (hosts that skip
devDependencies at build) doesn't apply. Video answers, booking, the scorecard link and
a card drag are not covered yet.

## 2026-12-04 — A background loop, receipt retries, releases and an update notice

The retention sweep ran on a setInterval of a day, so a host that restarts more often
never reached it. Now src/lib/data/scheduled.ts keeps each job's last run in a Setting
and a five-minute tick runs whatever is due: retention daily, receipt retries every 15
minutes, pruning RateHit daily (the 2% chance per post is gone). A Setting compare-and-set
lets one replica take each run.

Only receipts are retried, because they are the one message Recruited already sends by
itself: unsent, written by the app, under three tries (Message.attempts), less than two
days old, and only while the receipt is switched on. A person's draft is never sent by
the loop, whatever its sendError says.

Releases: 0.2.0 is the first, with CHANGELOG.md in the README's voice and a v* tag that
publishes the image as :latest. The MCP serverInfo reads the version from package.json.
The owner's Advanced tab asks GitHub's releases API once a day (cached in a Setting, a
four-second timeout, quiet on failure) and says how to upgrade on each host. It never
upgrades anything. CLAUDE.md now says migrations stay additive within a minor version.

HTTPS for Compose is an overlay (docker-compose.https.yml) running Caddy with DOMAIN
from .env: a fact about the host, so it doesn't break the one-variable rule.

## 4 Dec 2026: workspace export and import

`src/lib/data/transfer.ts`, after Hired's, with `COVERAGE` typed over `Prisma.ModelName`.
Two calls differ from Hired. Import goes into an EMPTY workspace only (no jobs, archived
or not) instead of merging by natural key: applicants don't have a natural key that
survives (one email can apply to two jobs, and answers belong to a submission), and a
restore that refuses is safer than one that guesses. Every row gets a new id, so a file
restores on the instance that wrote it, but public addresses (listing and form slugs,
screening, booking, reference and scorecard tokens, the careers slug) are kept when free,
because the point of a move is that links already posted on boards keep working.
Files ride along in the browser download as base64; the MCP export leaves their bytes
out to stay small. Archived rows stay out (invariant 9). Teammates, connections and the
mailbox are skipped as credentials. The restore is a POST route, not a server action,
because a backup with files is bigger than an action takes; it checks Origin.

## 4 Dec 2026: undo is a restore, not a tool

Undo after a tier click puts back the tier with its reason and who decided it
(`restoreTier`), because clearing a reason Claude wrote is the kind of silent loss the
undo exists to prevent. It has no tool: an assistant sets the tier again.

## 4 Dec 2026: reports read a stage history, starters carry no pay

Reports (3.1.2) needed to know when people moved, which nothing recorded. `StageChange`
is written in the same transaction as every move between stages (one, many, closing a
role); a move between two of a job's own steps within one stage isn't one, and a
re-application that resets to NEW isn't either. Applicants moved before it existed count
as reaching the stage they're on and add nothing to the times, and the report and the
tool say so. One tool, `hiring_report`, for recruiters and the owner; listing_report
stays for comparing one job's listings.

Starters (3.1.1) are `src/lib/starters.ts`, chosen by `create_job`'s `starter` and the
New role picker, rather than a template library with its own tools: five roles cover
the first hires this product is for, and a tool per template would cost routing. They
write a description that says "Pay and hours: to be set", a form with no must-haves
marked, and DRAFT listings only. A rule test fails if a starter states pay or marks a
must-have (invariant 8).

## 4 Dec 2026: the apply form against WCAG 2.2 AA

`npm run browser` now builds an apply page with every question type and runs axe
(@axe-core/playwright) on load and after a send with empty required fields, with reduced
motion on so the fade-in doesn't fool the contrast check. It found two real problems.
Question labels were divs: every control now takes `aria-labelledby` its label,
`aria-describedby` its error and hint, `aria-required` and `aria-invalid`, and choice
sets are a radiogroup or group named by the question. And `--rt-faint` was 4.37:1 on the
canvas: it moved from #707277 to #6B6D72 (4.7:1) in tokens.css, tokens.json, pal.json
and BRAND.md, and the primary button darkens on hover instead of lightening (4.18:1).
A failed send now focuses the first field with an error, and the form message is a live
region.

## 4 Dec 2026: the manual, and where applicants read about the recorder

The docs site (1.8.1) is Mintlify from `docs/`, like Hired's, so docs.recruited.tools is
one setting in a Mintlify account away; nothing in the repo deploys it. The tool pages are
generated by `tools/gen-tool-docs.mjs`, which loads `tools.ts` through jiti, as the probe
and the eval do, instead of Hired's text parsing. Every tool must sit in exactly one area
in that script, and `--check` (in `npm run check`) fails on a stale page, an unplaced
tool, or a README count that doesn't match the array. The tool pages are generated whole;
hand-written prose lives in the area intros in the script. `docs/DEPLOY.md` became
`docs/hosting.md`, kept as `.md` so GitHub still renders it for the links that point there.

The page for applicants (1.8.2) is `/how-forms-work` on the instance itself, not a docs
page: an applicant is already on that host, it works when the docs site doesn't, and it
can't drift from the recorder without someone editing a file beside it. Not indexed, like
every public path but the careers page. The docs' provenance page is for the team.

## 4 Dec 2026: small P1s, and an index check that can fail

"Also applied to" (3.1.8) reads the Candidate's other applications, since a workspace
already has one Candidate per email; the seat's jobIds filter it, so a hiring manager
never learns a job they weren't given exists (probe line). Client recipes (2.2.4) are
`src/lib/mcp/clients.ts`, ported from Hired without its bearer-header recipe (Recruited's
handler takes the token in the path only) and rendered inside ConnectionUrl, because only
that component knows the URL after it's made. The teammate card (2.1.5) shares
`checklistDismissedAt` with the owner's checklist: one person only ever sees one of them.

Indexes (3.2.2): Application (userId, createdAt) and (candidateId), Message (userId,
status), Job (closedAt). The probe EXPLAINs the five hot filters with `enable_seqscan`
off for the transaction, because a probe-sized table is always seq-scanned otherwise and
the check would pass with or without the index. Checked by dropping one in a rolled-back
transaction: the plan goes back to a Seq Scan. 2.7.2 (mailbox prefill) was already done.

## 4 Dec 2026: one send, one post; sessions that lapse

Idempotent public posts (3.3.2): the form makes one id per send and posts it with every
try. `Application.requestId` and `Submission.requestId` are unique; a repeat finds the
first post and answers ok (`repeat: true`, so the apply route sends no second receipt).
Two tries arriving at the same moment collide on a unique constraint, and the loser
looks the winner up; `upsertCandidate` does the same for a new email, which the probe's
concurrent case found. The ids aren't carried by a workspace backup: they only mean
something on the instance that took the post. The form also ignores a second submit
while one is in flight.

Sessions (3.4.5): renewed on use (at most one write an hour), ended after 14 idle days,
capped at 90 days from sign-in. The cookie is set once to the cap, because a page can't
set cookies; the server enforces the idle rule from `Session.expiresAt`. Settings,
Account lists the person's sessions and signs out the rest. No tool: these are one
person's browser sign-ins, and a password reset (which an assistant can start) already
ends every session.

## 4 Dec 2026: Move to…, lint, and the image on every PR

The board's cards (3.5.2) became a div with a stretched link and a Move to… select above
it, because a select inside a link is invalid and unreachable by keyboard. The move goes
through the same `moveTo` as a drop, so it offers the same undo.

Lint (3.6.2): eslint 9 flat config with `@next/eslint-plugin-next` and
`eslint-plugin-react-hooks` 5, through typescript-eslint's parser, as devDependencies
(only the gate runs it). Two findings on day one: no-page-custom-font, which is written
for pages/_document and is off for the App Router root layout, and one stale
eslint-disable. `next build` still skips lint, since a host's build has no devDependencies.

Image (3.6.4): the smoke test that guarded publishing is now `tools/image-test.sh` and
runs on pull requests too, through `docker-compose.yml` itself, and ends with an MCP
tools/list through a connection row written into the fresh database (the server only
sees a token hash, so that's what the setup screen would have made). This sandbox can't
run `npm ci` inside a Docker build (its proxy), so the script's MCP half was checked
against a local `next start`, and CI is its first full run.

A note for whoever sees it again: PR 38's browser step failed once in CI, on the
"Write the application form" click in the without-Claude check, and passed on its one
re-run. Locally one run in about eight had one failing check that wasn't captured; the
rest passed, including one on a database the probe had just used, as CI does. If it
recurs, capture the page's URL and h1 at the failure.

## 2026-12-04: Recent from Claude, and the public links' review

Recent from Claude (plan 2.2.3) is a `ToolCall` row per call to a tool that isn't
read-only, written by the MCP handler after `reach`, successful or not, holding the tool
name and the job and application ids it named, never the arguments. Names resolve at read
time, so a deleted or archived record just drops its link. It's shown on Jobs to seats
that see everything, since it's workspace-wide. There's no tool for it on purpose: an
assistant reading back what assistants did is circular, and every tool costs routing.
It isn't in the backup (COVERAGE skips it): it's a log of this instance, not workspace
content. The handler records without awaiting so a slow insert never delays a reply; the
probe waits a moment before it reads.

Public paths (3.4.10): `submitReference` and `bookSlot` refused a closed link but not an
archived job, whose pages already 404; now they refuse both. `/s/` printed an uploaded
file's name as the answer; a name can carry personal detail, so it now says a file was
given and no more.

## 2026-12-04: Two-factor sign-in (3.4.4)

TOTP by hand in `src/lib/totp.ts` (node:crypto, about 100 lines, checked against
RFC 6238's vectors in the rules test) rather than a dependency. A code is good for its
step and one either side, and `totpLastStep` makes each step work once; the write is
an `updateMany` on `totpLastStep < step`, so two requests with the same code can't
both win. Recovery codes are stored as SHA-256 hashes; the secret can't be hashed and
sits in the row as the mailbox password does.

The second step of sign-in is a `LoginChallenge` row, not a signed cookie: there's no
server secret to sign with (one variable), and a row works across replicas. Five wrong
codes or ten minutes end it. A password reset no longer signs someone with it on
straight in; it opens the same challenge.

No MCP tool turns it on, off, requires it or clears a teammate's, and the probe checks
none appears. That breaks rule zero on purpose: the connection an assistant holds is
the credential the rule protects against, and a prompt-injected "turn off two-factor
for the team" must have nowhere to land. `list_team` reports who has it. When the owner
requires it, `requireSeat` sends anyone without it to /two-factor and the MCP handler
refuses every tool call for them, so a connection made earlier can't route around it.
The owner must have it on before requiring it, so the rule can't lock them out.

No QR code: the page shows the key grouped in fours and an otpauth: link, which every
authenticator takes. A QR encoder is a dependency or a few hundred lines; add one if
people find typing the key a problem.

The flaky browser check had a root cause after all: the job page rendered "no form
yet" and the form list as two different trees, so the first save of an application
form swapped the editor out for a new card, sometimes before its "Saved" message
rendered. The list is now one keyed list, so the editor stays mounted. Three local runs
in a row passed afterwards.

list_team's description gained one sentence (who has two-factor, and that no tool
changes it). The eval wasn't run; it needs an API key this session doesn't have.

## 2026-12-14 — Time on a work sample

Work-sample answers now carry `timeSpent` from the recorder's existing counts (focusMs,
typingMs, awayCount, awayMs); no schema change. It is time with the answer box in focus,
not time on the task: reading the brief, or drafting in another app and pasting, doesn't
count, so the copy says "in the answer box" and the tool description says to read it as
context. Shown for `task` questions only, by the form's current question type; a question
since removed from the form shows no time. The eval wasn't run (no API key here).

## 2026-12-14 — Suggesting the next listing test

`listing_report` gains `nextTest` (pure, `nextListingTest` in src/lib/listing-score.ts),
shown on the listing it names on the job's page. One suggestion at a time, in order:
wait while bestListing isn't confident, pause a LIVE listing on the leader's board that
costs at least twice as much per A-tier (or has ten applicants and no A), write the next
variant from a confident leader, or give a lone listing with five applicants a
challenger. Pause is only a suggestion; the tool description says to ask first.

Dropped: a "record spend" nudge when some listings have spend and others don't. Spend 0
means both "free" and "not recorded", so it would nag forever about the careers page.
The variant letter matches create_listing's: the first free letter on that board.

## 2026-12-14 — Duplicate, Cmd+K, saved views, theme (QOL thread)

- Duplicating a job is `create_job` with `copy_from`, not a new tool: the count stays put and an assistant already reaches for create_job when a role is being opened. Listings copy as drafts with new slugs, no externalUrl or spend; applicants never copy.
- Cmd+K and its search (`src/lib/data/find.ts`) have no tool: an assistant finds people with list_applications' search. The search is its own lean query, not listApplications, which loads every answer for the provenance roll-up.
- Saved views on Applicants are a display preference on the person's own User row (savedViews), keyed by personId like checklistDismissedAt, with no tool. A view holds only filter keys (cleanQuery); the page still scopes by seat, so a view can't widen what anyone sees. Not in the backup: User is skipped.
- The last Applicants filter is remembered in localStorage, not the database: it's per device by nature, and `?all=1` is the escape hatch Clear uses.
- The theme is localStorage plus data-theme on <html>, applied by an inline script before paint. `.field` is unlayered CSS, so it beats Tailwind width utilities; `.field.w-auto` and `.field-sm` exist for inline fields.

## 2026-12-14: Message templates (roadmap item 24)

A `MessageTemplate` row per saved wording, keyed by name in the workspace. Its
placeholders are exactly `draft_messages`' (BULK_PLACEHOLDERS), checked when it's
saved, so a template can never hold a `{time}` that would reach an applicant as braces.
Offers have no templates: an offer states one person's terms, which come from the
recorded offer, and `draft_messages` already refuses them.

One new tool, `save_message_template`, which adds, changes, deletes and adds the
starters, and returns the whole list each time, so there's no separate list tool:
`prep_message` returns the templates for the kind being written, which is where an
assistant needs them, and `draft_messages` takes `template_id`. Drafting one applicant
from the app goes through the same `draftMany`, so one person and fifty are the same
code. Templates are content: they're in the backup (an empty workspace may already have
some, so a name it has keeps its own words) and narrow roles don't get the tool, as
they don't get messages.

## 2026-12-14: Calendar invites, booking confirmations and reminders

`src/lib/ics.ts` writes one VEVENT by hand (about 100 lines, RFC 5545 escaping and
75-octet folding, tested in rules.test.mjs) rather than a dependency. Times go out in
UTC, so no zone tables. The UID is the interview's, so a second invite for a new time
updates the event; SEQUENCE is how many went before. nodemailer's `icalEvent` attaches
it as METHOD:REQUEST, which mail clients show as an invite.

A message is tied to an interview by `Message.interviewId`. An INTERVIEW_INVITE with no
interview_id takes the applicant's one upcoming interview with a time, if there's
exactly one; otherwise the assistant names it. Only a send from the mailbox can carry
the file; "Open in email" can't attach, which is why the applicant page and Your
interviews have an Add to calendar download.

What goes out without a press, and why it doesn't break the rule that nothing reaches
an applicant without a yes: the booking confirmation is a receipt for what the
applicant just did (picked a time), tied to the same switch as the application receipt
and sent after the response, like it. The reminder repeats an agreed time and place,
and is off until the owner turns it on, which is their yes to every one. It goes
between two and twenty-four hours ahead, once per time (`Interview.remindedFor`,
claimed with an updateMany so two replicas can't both send), and isn't retried: a
retried reminder would be late. Both count against the 150 a day.

The applicant's time zone (`Candidate.timeZone`) comes from their browser on the apply
and booking pages, checked against Intl. A time in an email is written in it, or in UTC
saying so; the attached invite is right either way.

Not done: a cancelled or moved interview doesn't send a CANCEL or an update by itself.
That's a message the person should see first, and the next invite they send for the
new time updates the event. The eval wasn't run for the changed descriptions (no API
key in this session).
## 2026-12-14: Skeletons without loading.tsx; error and not-found pages

The idea list asked for loading.tsx skeletons. They went in and came straight back out:
in a production build, any loading.tsx above a page makes a server action's
revalidatePath miss the page some of the time. The save lands and the action's
response carries the new tree, but the screen keeps the old render until a reload;
even `router.refresh()` doesn't repaint it. It reproduces on main plus a one-line
`loading.tsx` (Settings, Set it up: two of three tries stuck), not in `next dev`, not
with fonts or prefetches blocked, and not because of `dynamic = "force-dynamic"`
(removing it looked like a fix once, then failed three of three). Next 15.5.29 is the
newest 15. The browser tests caught it as flakes in the tier Undo, the two-factor setup
and Sign out everywhere else, all of which depend on that in-place refresh.

So the skeletons are shown by `NavPending` in the app layout: a capture-phase click
listener on in-app links (and an `rt:navigate` event from J and K) swaps the page for
the target's skeleton, and new layout children (the navigation committed) or ten
seconds put the page back. No Suspense boundary wraps a page. Worth retrying
loading.tsx after the move to Next 16, with the browser test run three times.

Error pages: `(app)/error.tsx` inside the sidebar, `app/error.tsx` for public pages in
words for an applicant, `global-error.tsx` in plain HTML. `onRequestError` in
instrumentation records render failures in ErrorEvent under the digest the page shows,
so "Reference 123" can be found in health. Its import sits inside the nodejs branch;
after an early return it pulls nodemailer into the edge bundle and `next dev` fails.
Pages that read one record by id wrap the read in `found()`, so a missing or archived
job or applicant is a 404 page, not a server error (it was a 500 before).

## 2026-12-14 — Copied answers and shared contact details

`get_application` gains `signals`, built in `applicantSignals` (applications.ts):

- Copied answers are compared in Postgres, both sides normalized the same way
  (`lower`, non-alphanumerics to one space, trimmed), so there's no fingerprint column
  to backfill and no JS/SQL normalization to keep in step. It's a scan of the
  workspace's answers per applicant page; fine at the sizes this is built for. If it
  isn't, an expression index on (userId, normalized value) is the fix, but Prisma
  can't declare one and would try to drop it, so not before it's needed. Twelve words
  minimum, written answers only, other candidates only (reusing your own answer across
  roles is normal). Exact matches only; near-duplicates were left out.
- Shared contacts: last nine digits of the phone (needs seven or more), and the email
  as an inbox (no +tag, no dots at Gmail). Same workspace, unarchived, and only jobs the
  seat reaches; the interviewer view of get_application leaves signals out entirely.
- `Candidate.otherNames` (additive migration) keeps earlier names when an email applies
  again under a different one, compared without case, accents or punctuation; ten kept.
  It's in the applicant's data export.

Copy says "likely copied" and "possibly the same person", each with an innocent reading,
and the probe checks no note uses cheat, fraud, fake or lying. The eval wasn't run.
## 2026-12-14 — Add by hand, snooze, mentions (QOL thread)

- Pasting a resume fills the add form through `src/lib/profile-parse.ts`, a pure regex pass
  for name, email, phone and links. No model call: the person checks the fields before
  saving, and the paste is kept as a note only if they tick it.
- Snooze hides an application from Today and the brief only. Lists, reports and booked
  interviews ignore it on purpose: snoozing is "not now", and hiding someone from the
  pipeline would make them easy to lose. One tool, `snooze_applicants`, takes one id or
  many and `until: null` wakes; hiring managers get it for their own roles.
- Mentions resolve at write time against people who can open the applicant (first name or
  email local part), and store person ids on `Note.mentions`. No notification is sent; they
  show on Today. A backup restore clears authors and mentions, since person ids don't
  travel between instances.
## 2026-12-14: Daily brief by email, and webhooks out (Slack or signed JSON)

The brief email is each person's own setting (`User.briefEmail`, `briefHour`,
`timeZone`), set from Settings, Account or `set_brief_email`, which every role gets: it
only ever changes the connected person's own row. It goes from the workspace's mailbox
to the person's own address, so it never reaches an applicant and the "nothing to an
applicant without a yes" rule isn't touched. It doesn't count against the mailbox's 150
a day, which is about applicants. Owners and recruiters get daily_brief in words; a
narrow seat gets only interviews in its scope (its jobs, or the panels it's on) and the
ones with no scorecard, so the email can't widen what a role sees. Due from the chosen
hour to two hours after, so turning it on at night doesn't send one that night; once a
local day via `briefSentOn`, claimed with an updateMany. An empty day sends nothing.

Webhooks are the owner's (`set_webhooks` is in OWNER_TOOLS): they're workspace settings
and a URL into someone's Slack. Five events: applied (apply link only, not imports or
add_applicant), a_tier (decided, or newly proposed by Claude on an undecided applicant),
stage, hired, booked. A move to HIRED is "hired" to hooks that take it and "stage" only
to hooks that don't, so one channel doesn't get two lines. The call sites are in the
data layer (moveStage, moveMany, setTier, proposeTiers, submitApplication, bookSlot),
after the write, so the app and every tool fire the same events.

What leaves: name, job, stage or tier, a link into the app. No email, phone, answer,
note or file, the same line the share link draws; a probe case looks for the email and
phone in every body. Delivery is fire-and-forget after the change (five-second timeout,
no retries, last status kept on the hook) so a slow endpoint never slows a move. SSRF:
https only, no credentials in the URL, no localhost or private literal at save, and the
host's DNS answers are checked against private ranges at every delivery; redirects
aren't followed. A gap: a DNS answer can change between the check and fetch's own
lookup. Pinning the address would need a custom agent; for a hook the owner typed, the
check is a guard against mistakes and the obvious misuse on a shared instance, not a
wall. Webhooks are left out of the backup (COVERAGE says why).
## 2026-12-14: Paging past 500, and J prefetched

`list_applications` takes `cursor` and returns `nextCursor`, using Prisma's own cursor
paging over the list's order (tier nulls-last, then createdAt, then id). Checked first
in a scratch run: 230 rows with null tiers, ranks and tied dates, walked 37 at a time,
came back identical to one unpaged read. The cursor is an applicant id; one from
another workspace is a UserError before any read, so it can't be used to probe order.
The Applicants screen pages 200 at a time with `after` and `from` (the count, for the
"201–400 of 456" line) and falls back to the top on a stale cursor.

`applicationNeighbors` no longer reads 500 ids: previous and next come from cursor
reads around the row, position from up to 2,000 ids before it (null past that).

`compact` is a separate function, `listApplicationsCompact`, rather than a flag on
`listApplications`: a union return type broke every screen that reads the full row. It
skips the answers join entirely, which is most of the list's cost.

J's target is a `<Link prefetch>` (only next; each prefetch is a full server render),
and `experimental.staleTimes.static` is 30 s, Next's minimum, so a prefetched page is
reused for half a minute rather than five.

## 2026-12-14: The speed list from the December ideas

- **Reads side by side, not streamed.** The applicant and job pages now make one
  `Promise.all` of their reads, wrapped in `found()` so whichever read notices a
  missing record first gives the 404. Streaming the applicant page behind Suspense was
  the idea, but a Suspense boundary above a page is what breaks the in-place refresh
  after a server action (see "Skeletons without loading.tsx"), and that page is all
  server actions. Parallel reads get most of the win without a boundary.
- **Video.** `RecordedVideo` sets no `src` until it's within 300px of the screen, then
  loads metadata with `#t=0.001` so the first frame shows as its poster (Safari draws
  nothing otherwise). `/files/[id]` answers a range with `substring()` in Postgres
  (`readUploadRange`, userId in the raw SQL too) and caps an open range at 4 MB, so a
  seek no longer pulls the whole file out of the database.
- **Trigram indexes** are created in a `DO` block that swallows a refused
  `CREATE EXTENSION`, and are not in schema.prisma, so a host without pg_trgm still
  migrates. `prisma migrate diff` reports them as extra; that's expected. Checked with
  a role that can't create extensions: the migration applies and skips them.
- **Slow queries** go to a `SlowQuery` table (SQL with placeholders, never params; one
  a minute per statement per process; newest 200). Not an ErrorEvent, so they don't
  count toward the error alert. Server-Timing uses AsyncLocalStorage, filled from a
  `$extends` query hook, not from `$on("query")`: the event fires outside the
  request's async context and every request read zero.
- **Apply page bundle.** 27 kB of its own gzipped JS came from importing
  `WRITTEN_TYPES` from forms.ts (which pulls zod, 14.6 kB) and `toHtml` from boards.ts
  (every board guide). They now live in question-types.ts and markdown.ts, re-exported
  from the old modules and imported with a relative `.ts` path, because
  tools/rules.test.mjs loads those files in plain Node (`allowImportingTsExtensions` is
  on for that). The recorder is a `next/dynamic` import. First load 130 kB to 112 kB.
- **Not done here:** object storage for uploads (an L, and it wants a bucket to test
  against), and checking cold start on Railway (William's account). The image was
  already standalone on bookworm-slim, so there was nothing obvious to prune.

## 2026-12-14: Replies from applicants, read over IMAP

The mailbox's own inbox, with its SMTP username and password: the owner adds only the
IMAP host (`Mailbox.imapHost`, empty = off). imapflow and mailparser, the pair Hired
uses, loaded with a dynamic import only when a check runs, and listed in
serverExternalPackages. A reply is a Message with kind REPLY and a new status RECEIVED,
so the log shows both sides in one list; it can't be edited, sent or deleted (sent
messages can't be deleted either), and save_message refuses RECEIVED, so an assistant
can't invent one. `Message.externalId` (the Message-ID, unique per workspace) makes a
second read a no-op.

Privacy line: envelopes are read for the sender only; a body is downloaded only when the
sender's address is an applicant in this workspace, and everything else is never
stored. The inbox is opened read-only. Attachments are left in the inbox; the text is
kept with the quoted history cut (`src/lib/reply-text.ts`, tested). A reply goes under
the applicant's live application they were last written to, else the newest.

The loop checks every fifteen minutes from the last UID; a new UIDVALIDITY, or the first
check, looks back 14 days. A failure is kept on the mailbox (Settings shows it) rather
than recorded as a server error, so a changed password doesn't trip the error-alert
email four times an hour. The fetch from a live IMAP server isn't in the probe (it
would need a fake IMAP server); the probe covers filing, dedupe, the cross-workspace
line, the refusals and a sign-in that can't connect.

## 2026-12-14: Send later, withdraw, "I posted it", ready for screening

Send later is `Message.sendAt` on a DRAFT, set by `send_message` with `send_at` (or the
applicant page's button) and sent by a five-minute loop job through the same
`sendMessage`, so the daily limit and the mailbox rules hold. The approval is the same
as sending now: the person saw the draft and said send, at a time. "morning" is 9:00
where the applicant is (`nextMorning` in ics.ts, tested across a DST change), at least
ten minutes ahead. The job claims each draft by clearing sendAt with an updateMany
before sending; a failure leaves the draft with "Scheduled send didn't go" and no retry.
No new tool: send_message grew one argument.

Withdraw is the applicant's own act on /status/<token>, a plain form post (works without
script) under the public rate limit. It sets `Application.withdrawnAt`, moves them to
REJECTED with a StageChange and cancels SCHEDULED interviews, in one transaction; it
refuses someone HIRED and is idempotent. Nothing is emailed; the team sees it on the
page, the history, the brief and stage webhooks. The status page then says Withdrawn.

"I posted it" needed no data change: update_listing already took external_url. Reopen a
closed job already existed (Open for applications). Ready for screening is a brief
section only: NEW, qualified true, job has a screening form, no SCREENING_INVITE drafted
or sent. It suggests; the assistant drafts on a yes.

## 2026-12-14: The offer page (/offer/<token>)

Each Offer version gets its own token when it's recorded (`Offer.token`, minted on first
use for older rows, regenerated on restore like the other public tokens). One link per
version rather than per application, so a link in an old email can never show newer
terms by surprise: it says "replaced". Terms show only when the version is EXTENDED; a
DRAFT says not ready, so a figure still being argued over never leaks. Accept needs the
typed full name (`acceptedName`), decline doesn't; `answeredBy` = "applicant" tells the
team it was the applicant's press, and the team setting a status clears it. The first
answer stands (an updateMany on status EXTENDED). Accepting doesn't move the stage:
HIRED is the person's call, and it's what fires the hired webhook. Plain form posts
under the public rate limit; error codes, not text, travel in the redirect, so the page
can't be made to show arbitrary words. No new tool: record_offer returns link, and
prep_message's offer carries it with guidance to mark the version EXTENDED when it goes.

## 2026-12-14 — Activity CSV and the careers job feed

Recent from Claude gets a CSV download (/files/activity, owner and recruiter only, like the
list), capped at the last 100; every cell is formula-defused because tool names and record
titles come from applicants and assistants. The careers feed is Indeed's XML at
/careers/<slug>/feed.xml: the format most aggregators accept, built from the same query as
the careers page, so a job leaves the feed the moment it leaves the page. No new tool:
update_company returns careersFeedUrl.

## 2026-12-14 — Talent pool and merging applicants

talent_pool is a read, not a list_applications argument: it answers a different question
(people, not applications) and returns one row per person, their strongest past
application. The pool is applications that are over (REJECTED, or the job CLOSED) and were
strong (tier A or B, decided or proposed, or ever moved to INTERVIEW or OFFER), minus anyone
in the job, hired anywhere or who ever withdrew: withdrawing is them saying no, and the pool
should not be the way around that. Bringing someone in is add_applicant (email-matched), so
nothing goes to them without the person approving a message.

merge_applicants takes two application ids, since that is what get_application's
sharedContact signal names. Where both applied to the same job the duplicate's rows are
re-pointed to the kept application and the duplicate application deleted; the kept stage and
tier stand. Two offer histories for one job refuse rather than renumber versions. The
duplicate's email lands in Candidate.otherEmails, which upsertCandidate, IMAP reply filing,
search and the privacy tools all read, so a merge never strands mail or a data request.
Never automatic: a shared phone or inbox is often two people.

## 2026-12-14 — Hire handoff, evergreen jobs and referral links

The handoff is derived, not stored: offer ACCEPTED, a startDate on the latest offer, a SENT
non-rejection message since the hire, the job CLOSED, and nobody in the close-out stages
without a rejection message (close-out's own test). A ticked checklist would need a tool to
tick it and would drift from the record; this way doing the step is ticking it, and
get_application and the brief carry it with no new tool. Evergreen drops the last two
items and keeps a hire from offering the close-out on the job page.

Referral codes live on User.refCode, made lazily, not per listing: one code works on any
apply link, including the careers page. The code is not a secret (it opens nothing), and
referrerFor only credits a code whose owner is this workspace's owner or a member, so a
code from elsewhere on the instance is ignored. Application.referredById is a plain id, no
relation, and is cleared on import like a note's author, since accounts don't travel.

## 2026-12-14 — Question bank and blind review

The question bank is derived from every non-archived, non-sample job's forms, deduped by
type plus wording (case and punctuation ignored), not a table of saved favourites: the
questions you have asked are the bank, and there is nothing to keep in step. It returns
questions whole so a copy keeps its knockout rule; the editor regenerates an id only on a
clash within the form.

Blind review is a display preference (a cookie, rt-blind), so no tool and no column, like
the theme. It masks names as "Applicant XXXX" from the application id's last four
characters, which stays the same on every screen. It hides Worth a closer look entirely,
since those notes name people, and leaves the messages section and the delete box alone,
which need the real address and name to work. An assistant ranking through rank_applicants
reads names as before; the rubric is what it ranks on.

## 2026-12-14 — Apply pages in Spanish and Filipino

Language is per listing (Listing.language, en/es/fil), not per job or workspace: the same
role can run an English listing on LinkedIn and a Spanish one elsewhere, and a split test
can compare them. Only the page's own words are translated, from src/lib/apply-i18n.ts,
which the server page and the client form both import (the form gets the language code,
since functions can't cross to the client). The employer's text is shown as written.
Stored answers don't change: a yes/no radio still submits "Yes" or "No" with a translated
label, so knockouts, tools and reports need nothing. Server errors stay English in the
code and the form swaps the known ones by exact match; rules.test fails if a language
misses a phrase or a validateAnswer message. Not translated yet: formatPay and whereLine
on the facts row, the receipt email, /how-forms-work (its link says "in English"), and
the /f/ screening page. The Spanish and Filipino copy was written here, not by a native
reviewer; worth a read by one before leaning on it.

## 2026-12-14 — The voluntary demographics survey

Its own table (DemographicAnswer), linked to the application only so the report can count
who reached an interview or was hired, and so it's deleted with them. Nothing reads it
per person except the applicant's own data request (privacy.ts), which is theirs by right.
get_application, lists, the timeline, the packet and the share page never touch it; the
probe asserts get_application and list_applications don't. Workspace backups skip it,
because export_workspace can hand rows to an assistant. demographics_report is owner-only
(OWNER_TOOLS) and prints counts with any cell under five as "fewer than 5". The survey
lives on the status page rather than the apply form, so it's plainly separate from the
application and can be answered after the fact; the apply response carries the link back
to the thank-you screen. Off by default, per job, since the categories are US EEO ones.

## 14 Dec 2026: CI runs where it earns it

The repository is public, so GitHub-hosted minutes cost nothing; the waste was wall time and
queue. The gate no longer re-runs on the push to main (the merge is what the pull request
already tested, and Railway deploys before a second run would finish), and prose-only pull
requests skip it, except the files `npm run check` reads. The two-platform image build (about
16 minutes, arm64 under emulation) ran on every merge; it now runs on tags and nightly for
`:main` when main changed, and pull requests run the image test only when they touch
packaging. Load and screens stay in the gate: together they take about 12 seconds. Next's build
cache and Chromium are cached. If the repository ever goes private, look here first.

## 2026-12-14 — Cloudflare in front of Railway, not the app on Workers

William asked to take Recruited live on Cloudflare. The app stays on Railway and is served at
app.recruited.tools through a proxied CNAME in the recruited.tools zone (Cloudflare account
@bywilliaml, SSL mode Full). Moving the app onto Workers was the alternative and was turned down:
mail sync and sending need raw TCP (imapflow, nodemailer), the background loop in
instrumentation.ts assumes a long-lived process, and Prisma would need a driver adapter, all for no
gain a self-hoster would see. The landing page (site/) goes to GitHub Pages at recruited.tools;
site/CNAME names it, and the Pages site has to be enabled once in the repo settings with
"GitHub Actions" as the source, because configure-pages can't create it with the workflow token.

## 2026-12-14 — The landing page is rebuilt dark-first, for non-technical buyers

William asked for recruited.tools to read as the other side of hired.tools: dark by default
(a light toggle remains, stored in localStorage, never switched by the system setting), aimed at
people who aren't technical, with self-hosting cut to one FAQ answer and a footer link, and an
enterprise section ("our team builds it for you") whose Talk to us goes to William's address for
now. site/ no longer reuses Hired's site system; its styles and motion are its own. The app
screens come from .github/readme/*.webp, copied in by tools/build-site.sh so there is one copy.
Copy stays inside what the app does: it writes listings you paste (it doesn't post to boards),
drafts messages you send, and the funnel numbers are labelled illustrative.

## 2026-12-14 — No self-serve tier: open source or enterprise, and the site says so

William, 14 Dec: no free tier, no paid self-serve plan, no booking link, no design partners.
There are two ways in: run the open-source copy yourself, or email william@bywilliaml.com
and our team sets it up, builds it around the team's process and runs it (three packages:
set up for you, built around your process, private deployment; no public prices, "quoted
on a call", a written quote before work starts). Every "Start free" idea from the 14 Dec list
became "Open source on GitHub" or "Talk to us". The site now has /enterprise/ (packages, an
open source vs. run-by-us table, an intake form that only composes an email in the visitor's
own mail app, so the static site keeps no data), /security/ (facts the code backs, plus a
plain "no SOC 2 or ISO 27001 today"), and /free/ with two tools.

The free tools run the app's own rules in the browser: tools/gen-site-lib.mjs strips the
types from src/lib/markdown.ts, boards.ts and starters.ts into site/free/recruited-lib.js,
committed because the Pages workflow installs nothing; `npm run check` fails when it's
stale. The site's nav, footer, icons and head are one copy each in site/_partials/, filled
in by tools/site-includes.mjs at publish time (plain Node, no dependencies), which also adds
the Cloudflare Web Analytics beacon when site/analytics.json has a token. Pages now use
root-absolute paths (/styles.css), so preview _site/ from its root, not site/.

The public pages' "Hiring with" line is a link (PoweredBy in components/brand.tsx) with
?from=<page kind> only. No per-workspace referral code: with no self-serve sign-up there's
nothing to credit.
## 2026-12-15 — One-click Connect Claude: the instance is its own OAuth server

Claude's connector flow wants OAuth: a `401` on the MCP address pointing at protected
resource metadata, then DCR or a Client ID Metadata Document, S256 PKCE, and rotating
refresh tokens (claude.com/docs/connectors/building/authentication). Recruited now does
all of that itself at `/api/mcp`, with no new environment variable and no third-party
identity provider. Decisions worth keeping:

- **A signed-in connection is a `Connection` row**, not a second token store. The access
  token's hash sits in `tokenHash`, with `clientId`, `expiresAt` and a rotating
  `refreshHash` beside it. So everything that already held for connection URLs holds
  for OAuth: the person's own, their role via `seatFor`, re-resolved every POST, listed
  in Settings, gone when deleted. `primaryConnection` and `rotateConnection` ignore OAuth
  rows; an OAuth token is refused in a URL path (`inPath`), only a bearer header.
- **The connection URL stays.** ChatGPT, Cursor and self-hosted instances Claude can't
  reach still need it. Settings shows one-click only when the public address is https
  and not a private address; the URL sits under "Use a connection URL instead".
- **Sign-in comes back through a cookie, not a `next` query.** `/oauth/authorize` is a
  route handler (a page can't set cookies) that leaves its own path in
  `recruited_next`; every sign-in path ends with `redirect(await afterSignInPath())`,
  which only follows same-site paths. The Google and emailed-link sign-in added in
  parallel uses the same helper.
- **No rate limit on register or token.** Claude's calls all come from Anthropic's
  egress range, so a per-address limit would lock every user out together. Instead,
  registration prunes clients nobody connected with within a day.
- **CIMD is fetched, not stored**: https on a named host only, no redirects, 5 s, 32 KB.
- **Links to screens are added after the handler** (`withScreens` in tools.ts): a
  `screen` field from the tool name, the result's id, or the job_id/application_id it
  took. One place, so new tools get it free and no handler changed.
- The flow is exercised end to end in tools/browser.mjs (sign in, Allow, exchange,
  bearer, refresh rotation, spent tokens, Disconnect).

## 2026-12-14 — Passwordless sign-in and deleting a workspace; no self-serve sign-up

William's "do all of this" list began with making Recruited a hosted service (self-serve
sign-up, a free tier, Stripe per open role). He reversed that the same evening: there is no
free tier and no self-serve paid plan; Recruited is open source to self-host, or an
enterprise build his team does with a client directly. So none of the sign-up, waitlist,
pricing or plan-limit work landed. What did, because it helps any instance:

- Emailed one-time sign-in links (`SignInLink`, 20 minutes, SHA-256 only) and Google
  sign-in (hand-written authorization-code flow, keys in `Setting`, secret never read
  back). Both sign in EXISTING accounts only and never create one; accounts still come
  from /setup and invites. Two-factor still applies after either. The emailed link lands
  on a page with a button, because mail scanners open links and would spend a GET.
- Google failures come back as `/login?google=<code>`, never with the address in the URL.
- `systemMail()` in src/lib/data/system-mail.ts is the one path for mail the instance
  sends on its own behalf (sign-in links, password resets): the instance owner's
  connected mailbox, else the server log, as resets always did. Add other senders there.
- `set_google_sign_in` is an MCP tool (configuration gets a tool, invariant 6), owner
  only, with the instance-owner check in the data layer like `set_spam_check`.
- `delete_workspace` deletes the owner's account, teammates' accounts and all content in
  one transaction, after the company name (or owner email) is typed back; dry_run first.
  On an emptied instance it prints a fresh setup code so /setup works without a restart.
- `afterSignInPath()` in src/lib/auth.ts is the one place a sign-in decides where to go;
  the Claude-experience thread fills it in for OAuth's return path.


## 2026-12-15 — The hiring workflow lane: plan, sign-off, kits, blind debrief, check-ins, texting

Ten items from the 14 December list, built as one change. The calls worth remembering:

- **Sign-off gates two transitions and one row, nothing else.** A job going OPEN, an offer
  going EXTENDED, and a plan line. Only while User.approvals is on, only for non-owners, and
  approving applies the change rather than asking the teammate to try again. A job made from a
  plan line the owner approved skips the gate: the owner already said yes to that hire. One
  pending request per target; asking twice returns the same one.
- **The blind seal is per interview, and only where there is a panel** (memberIds or scorecard
  links). A one-person interview with a card typed in by the owner has nothing to be blind to.
  The seal applies everywhere a verdict shows: the app, get_application, list_interviews, the
  timeline and the /s/ share page. A card counts toward the panel through Scorecard.memberId,
  set only when the connected person files their own card, so the owner typing in someone's
  verdict doesn't fill that person's slot.
- **Check-ins are computed, not created at hire.** Due dates come from the accepted offer's
  start date, else the HIRED stage change; a CheckIn row exists only once one is recorded. The
  brief lists only the latest one due, so a hire nobody checked on for 90 days is one line.
- **Drop-off is counts only, by sendBeacon,** keyed (form, day, event), with no FK to Form so a
  burst of beacons can't hold locks on it. Unknown question ids are dropped. "Sent" is counted
  where the submission is saved, so a repeated send isn't counted twice.
- **Pool consent null means "not asked"** and is still offered, flagged; only an explicit false
  is left out. Prisma's `not: false` drops NULLs too, which the probe caught; it's spelled as an OR.
- **Points: the best matching number range counts, whatever the order.** First-match made
  "2 or more: 2, 5 or more: 3" score a ten-year veteran 2.
- **Texting is the owner's own Twilio, no provider of ours.** No account was signed up. Off
  until connected; the token is checked with Twilio before saving, never returned, and left out
  of the workspace backup (Texting is skipped in COVERAGE, like the mailbox password). WhatsApp's
  24-hour rule (error 63016) is explained on the draft rather than worked around with templates.
- **No-shows are folded into schedule_interview** (status NO_SHOW plus offer_times) rather than
  a sixth new tool.
- **The pay-range list is a reminder, not legal advice,** checked December 2026. State codes match
  case-sensitively so "Acme Co." and "Hi there" don't read as Colorado and Hawaii.

The es and fil strings added to the apply page (the pool box, the counting sentence) have had
no native review.

## 2026-12-14 — Cost: sleep when idle and a usage view, not R2 uploads or a shared sender

Measured before building: app.recruited.tools costs about $2.60 a month on Railway. The app
holds about 200 MB around the clock (about $2), Postgres about $0.45 of memory plus $0.15 for
its 1 GB volume, and CPU and traffic round to nothing. So the only lever worth pulling is the
app's idle memory. Railway's Serverless stops a service after five to ten minutes without
outbound packets, and the background loop queried the database every five minutes, so it could
never sleep. `sleep when idle` (a Setting, owner only, off by default) makes the loop skip its
tick once only the loop has touched the database for four minutes. Activity is any query not
run inside the loop (src/lib/idle.ts, an AsyncLocalStorage on globalThis because Next loads
instrumentation and routes as separate module copies). Waking counts as activity, so a woken
instance runs whatever came due within a minute. Off by default because on an always-on host it
only delays scheduled sends.

Not built, on purpose. Uploads on R2: production holds no uploaded files, and at Railway's
$0.15/GB a month the saving is cents until a workspace stores gigabytes. It would also add an
object store to transfer, privacy deletion and cascades. Revisit when files pass a few GB. A
shared Resend sender for hosted workspaces: William decided on 14 Dec that there is no
self-serve hosted service (open source, or an enterprise build per client), so there are no
hosted workspaces to send for. The cost view prices usage at Railway's rates and says it's an
estimate; the app can't read a host's bill.
## 2026-12-15 — The setup wizard, help and the tour, the story strip, dark public pages

William asked for the first ten minutes and the app's visuals to be plug-and-play for a
non-technical owner. Public self-serve sign-up was dropped the same evening (open source
or a build his team sets up), so the wizard hangs off /setup: setupAction now redirects to
/start, and Jobs shows a "Post your first role" card while the workspace has no
non-sample job. The wizard is one data call, `launchRole` in data/starters.ts, made only
at the last step so going back never leaves half a role. It has no tool on purpose:
Claude already does the same with create_job (starter) and update_listing, and every
tool costs routing quality. Pay and hours are never invented: given, they replace the
starter's "Pay and hours: To be set" section; not given, the section is dropped so a live
page never says "to be set". rules.test.mjs fails if a starter moves that section.

Help (the ? button) and the tour are display only, no tool and nothing saved. The tour
starts only from /jobs?tour=1 (the wizard's last screen and skip link, and Help), never by itself, so the
screenshot tests and returning people never meet it.

Applicants' pages default to dark (User.publicTheme, "dark"), which changes existing
instances' apply pages on upgrade; the CHANGELOG says how to keep light. The pin is an
inline script on the public pages, since the tokens switch on <html data-theme>. /s/ and
/score/ are the team's pages and keep following the viewer's own theme.

app/(app)/template.tsx re-mounts each screen so it arrives the same way. It is not a
Suspense boundary, so the loading.tsx problem in nav-pending.tsx doesn't apply; the
browser test's tier and stage undo steps, which rely on in-place refresh, still pass.

## 2026-12-15 — Alerts on your phone, an installable app, and the Chrome extension

Push is hand-written (src/lib/webpush.ts): RFC 8291 aes128gcm and RFC 8292 VAPID with
node:crypto, checked against the RFC's own test vector in rules.test.mjs, rather than the
web-push package and its dependencies. The VAPID key pair is made on first use and kept in
Setting "push.vapid", so there's still one variable.

Alerts fire only for A-tier, from notify()'s a_tier event, to devices whose person reaches
the job (seatFor + reaches) and never to an interviewer, whose seat never shows tiers. The
payload is the name, role and tier, encrypted end to end. Endpoints must be https on one
of the four browser push services (PUSH_HOSTS), so a subscription can't make the server
POST to an address of the caller's choosing. 404 and 410 delete the subscription.

No MCP tool for push on purpose: a subscription only exists in a browser that granted
permission, and Claude can't grant it. Same reason transfer.ts skips PushSubscription.

The extension (extension/, plain MV3, no build step) is a client of the MCP endpoint, not
a second API: list_jobs and add_applicant through a connection named "Browser extension",
one per person, made from Settings, Claude; primaryConnection ignores it so it never shows
as Claude's URL. It needs no host permissions because the endpoint already answers CORS
with *; activeTab and scripting read the page only when the popup opens. It stays out of
the image (.dockerignore) and ships as a release asset from release.yml. Publishing it in
the Chrome Web Store needs William's developer account.

## 2026-12-15: tool arguments are checked before the handler, and dry runs default to true

A review of all 69 tools for how Claude reads them. Three things came out of it.

Arguments are checked against the tool's own inputSchema in the transport
(src/lib/mcp/args.ts, pure, pinned in rules.test.mjs). Before, `{ stage: "Interview" }` or
`{ status: "LIVE" }` reached Prisma, threw a validation error, came back as "failed on the
server", and was logged by recordError, so a model's typo counted toward the error spike
alert. Now a case or style difference is fixed (enums fold case; "true" and "25" become a
boolean and a number; applicationId becomes application_id), and anything else is refused
with the names or values the tool takes. Unknown argument names are refused rather than
ignored: an ignored `id` used to surface as "job_id is required", which doesn't say what
went wrong. Renaming happens before `reach`, so a narrow role's ids are still checked
whatever they're spelt as. Only the top level is checked; nested lists stay the data
layer's.

Every dry_run defaults to true. close_out_job, merge_applicants and import_workspace
defaulted to false while their descriptions said "always dry run first"; a model that
skipped the flag did it for real. delete_workspace is a dry run until confirm is given.
tools/tools.test.mjs (in npm run check, no database) lints every definition: arguments
described, required ids say which tool they come from, snake_case words in descriptions
are real tools or arguments, dry runs default to true, and annotations agree with the
name and the word "permanent". hiring_plan and save_message_template are now
destructiveHint, since `delete` removes a line or a template for good.

Screen links moved to src/lib/mcp/screens.ts (pure). list_applications links to the
Applicants screen with the same filters, rows of any list link to their applicant, and
settings tools link to their Settings tab. save_message and send_message call their link
`screen` like everything else (it was `page`).

The tool-choice eval wasn't run: there's still no ANTHROPIC_API_KEY in the cloud
environment. Descriptions changed only in where ids come from and dry-run wording, not in
which tool to reach for.

## 2026-12-15: Security review fixes

A review of sign-in, OAuth, files, public routes and outbound requests. What changed and why:

- Two-factor codes are counted per account (RateHit, key = person + "2fa", 15 an hour, counted
  before the check so parallel requests can't slip under). The per-challenge five-try limit alone
  didn't hold: a challenge costs only the password, and successful password sign-ins are not counted.
- updateAccount asks for currentPassword when the email changes or a password is set; the action then
  ends the person's other sessions. A browser left signed in could otherwise change the email, then
  reset the password from it.
- Emailed sign-in and reset links use mailLinkBase(): the saved public address only. baseUrl() falls
  back to Host/X-Forwarded-Host, which a direct request can forge, and the email would carry the token
  to the forger's host. Without a saved address the sign-in page offers no emailed link and resets go to
  the log. The MCP reset link keeps ctx.baseUrl: it goes back to the token holder, not to an inbox.
- src/lib/public-net.ts: one https client for addresses someone else names. The private-address check
  runs inside the socket's DNS lookup, so DNS rebinding between check and connect can't reach the
  instance's network. Webhooks and the OAuth CIMD fetch (reachable WITHOUT sign-in) use it. SMTP, IMAP
  and the offsite S3 endpoint are left alone on purpose: they're instance-owner settings, and a
  self-hoster's mail relay or MinIO on their own network is a real setup.
- src/lib/body.ts readCapped: public routes count the body as it streams instead of request.text().
- /files/* use currentFileUser (also refuses someone who must set up two-factor); the range response
  now carries the same sandbox CSP and Content-Disposition as the full one.
- zod 3 -> 4 (GHSA-mrhx-c7xc-m3w5); typecheck and every test passed without code changes, but built-in
  validation messages read differently. effect pinned to 3.22.6 by override (GHSA-7589-6fvf-x4pw, a
  dependency of Prisma's CLI config); drop the override once Prisma ships a newer effect.
- Looked at and left: get_password_reset_link over MCP (two-factor still applies after a reset);
  push subscriptions (hosts are allow-listed); data isolation (spot-checked, the probe's
  cross-workspace lines cover it).

## 2026-12-15: Speed at 30,000 applicants

Profiled every app screen against the sample workspace cloned to 30,000 applicants and
120,000 answers, with every statement logged by Postgres.

- **Copied answers and shared contacts are index probes.** Both checks on the applicant
  page normalized every answer (or candidate) in the workspace on each view: 30 ms at
  3,000 applicants, 330 ms at 30,000, and again for the J prefetch of the next one.
  Expression indexes (migration 20261216120000_signal_indexes) on md5 of the normalized
  answer, the last nine phone digits and the inbox key; the queries must spell the same
  expressions. The copied-answer query is a LATERAL per answer so the planner can't
  trade the index for a hash join when its statistics say a text is common. md5 because
  a btree can't hold an essay; the plain normalized text is compared as well.
- **J and K.** Prisma's cursor over nullable sort keys (tier, proposedTier,
  proposedRank) is an OR of subselects that reads the whole list, twice. Neighbours now
  come from the first 2,001 ids in list order (one sorted read, 30 ms at 30,000, a few
  at 3,000) and fall back to the cursor only past that. Checked equal to paging the
  full list at both ends and around the boundary.
- **Waterfalls.** The job page made six reads one after another after its first round;
  the Applicants page four; getApplication three; Jobs one. Each is now a second
  Promise.all at most. Prisma still issues one query per include, so /jobs is ~125
  statements; `relationJoins` would cut that but is still a preview feature in 7.10,
  so it was left alone.
- **Row links don't prefetch.** Scrolling the 200-row Applicants page or a 500-card
  board sent a prefetch per row (190 and 240 requests). With no loading.tsx a prefetch
  gets only the layout, so it bought nothing a click needs.
- **Bundle.** Every app screen loads ~150 kB of gzipped JS, of which ~110 kB is React
  and Next; the app's own share is ~40 kB with no stray library, so nothing was cut.
  The 500-card board and 200-row list are 1.2 MB of HTML but 25-36 kB gzipped.
- **J's skeleton.** NavPending cleared its skeleton when the layout's children changed,
  but between two pages under one segment (applicant to applicant) the layout keeps the
  same children element, so after J the skeleton covered the new applicant until its
  ten-second timeout. It now also clears on a new pathname or query, which changes in
  the same commit as the page. Same on main before this; seen only with timing on a
  big workspace.
## 2026-12-15 — Phones: a bottom tab bar, touch sizes by media query, an offline page with no cache

- On screens under 768px the places move from the top bar to a fixed bar along the bottom
  (`TabBar` in nav.tsx). Its height is `--rt-tabbar` in globals.css (0 on wider screens);
  Help, the Undo toast and main's bottom padding read it. No counts on the tabs: a badge
  reads as "unread", and these are totals. The top bar stops being sticky on phones so the
  decision bar on an applicant can stick to the top alone.
- Touch sizing is `@media (pointer: coarse)`, not screen width: a narrow desktop window
  keeps the dense controls, a tablet gets the big ones. Buttons 40px (not 44: the tier
  switch and the decision bar stay to two rows), fields 16px so iOS Safari doesn't zoom.
- The service worker gains one fetch rule: a navigation that fails gets an offline page
  written inside sw.js. Still no caching, as the original comment says. It registers for
  everyone only in the installed app (display-mode standalone); in a browser tab the
  browser's own offline page is fine and the worker stays opt-in through push alerts.
- tools/screens.mjs adds two phone screens (job board, applicant). Playwright's full-page
  capture swaps device metrics and drops touch emulation (with isMobile it even lays the
  page out at 980px), so phones are captured by sizing the viewport to the page instead.


## 2026-12-15 — Accessibility: WCAG 2.2 AA on every screen, both themes

The browser test now runs axe (2.0 to 2.2, A and AA) on every app screen, every Settings
tab and every public page, in light and in dark (publicTheme "system" plus Playwright's
colorScheme), walks the form-heavy screens with Tab requiring a visible ring at each stop,
and checks nothing scrolls sideways at 320px. It loads the sample workspace for content and
makes an offer, reference, scorecard link and share link so each public page has one.

New token --rt-on-primary (white in light, the dark background in dark): white on the dark
primary was 2.62:1 and failed on every primary button. Dark --rt-faint went from L 0.6 to
0.645 so it clears 4.5:1 on surface and subtle too. brand/source/palette.py and
gen-tokens.py now regenerate tokens.css exactly (the light faint 0.535 from 55cdcf5 was
only hand-edited in tokens.css, and the primary-tint alpha hex was lost on regeneration).

a.link is underlined always (1.4.1, link in a text block). .icon-btn is in
@layer components so md:hidden still wins over its display. Collapsible's aside moved out
of <summary>: a link inside the toggle is a nested control. The applicant page's sticky
side panel is capped at the window height and scrolls itself, otherwise its last controls
could be focused off screen (2.4.11). The applicant grid needed grid-cols-[minmax(0,1fr)]
on phones: an auto track grows to the story strip's 640px min-content.

Left alone: axe's target-size on the Applicants tick boxes passes once the label has pr-2;
the label itself is the real target. The Quick switcher's input keeps outline-none, since
it is the only control in its dialog and has the caret. The J/K browser check flakes on
timing (PR #86 fixes it), not on anything here.

