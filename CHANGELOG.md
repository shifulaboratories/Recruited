# Changelog

What changed in each release, for the person running an instance. Newest first.
Upgrading is `docker compose pull && docker compose up -d` with Compose, or a redeploy
on Railway; migrations apply on start, and nothing here needs a step by hand unless it
says so.

## Unreleased

- Fixes from a walk through the whole app: an apply form answer with a NUL character
  in it (text copied out of a PDF can carry one) no longer fails with a server error;
  a link typed without https:// is kept as a link; the company name can't be saved
  blank; pay can't be negative and its currency is a three-letter code; offering an
  interview a bad time no longer leaves an empty round behind; a role started from a
  starter with pay says the pay instead of "to be set"; `import_applicants` names each
  skipped row by its real line in the file; the job page's buttons wrap on a phone; a
  withdrawn applicant's screening links close; `close_out_job` drafts no rejection for
  someone who withdrew; and an offer's currency must be a three-letter code and its
  respond-by date still ahead when it's extended.
- Accessibility to WCAG 2.2 AA across the app and every public page, in light and dark.
  Primary buttons in dark now use dark text (they were 2.6:1), faint text is a shade
  lighter in dark, icon buttons are 24px targets, links in sentences are underlined, and
  every app screen has a Skip to content link. Form results are announced to screen
  readers, Help and the tour keep keyboard focus where it belongs, nothing scrolls
  sideways at 320px, and motion stops when your system asks for less of it.
- Recruited on a phone. Jobs, Applicants and Settings move to a bar along the bottom,
  every control is at least 40 pixels tall on a touch screen, and fields use 16-pixel
  text so an iPhone doesn't zoom in when you tap one. A job's buttons wrap instead of
  pushing the page sideways, an applicant's story stacks instead of being cut off, Find
  opens at the top with a Cancel button, and Help opens as a sheet. A strip says when
  you're offline; installed, a screen that can't load shows an offline page instead of
  the browser's own. The Chrome extension follows the browser's light or dark setting,
  opens with Alt+Shift+R, adds with Ctrl+Enter, offers every email on the page without
  picking one, and can't add anyone until the roles have loaded.
- Claude's tools are harder to call wrong. A misnamed argument (applicationId for
  application_id) is read or answered with the name it meant, a value in the wrong case
  is accepted, and a value a tool doesn't take is answered with the ones it does. Before,
  those showed as "failed on the server" and counted toward the Health tab's errors and
  the error alert email.
- `close_out_job`, `merge_applicants` and `import_workspace` now preview unless told
  `dry_run: false`, like `draft_messages` and `delete_applicant_data` already did, and
  `delete_workspace` deletes nothing without `confirm`. `close_out_job` takes `{sender}`
  like the other message tools and refuses a placeholder it can't fill, which used to
  reach applicants as braces.
- More answers link to their screen: the Applicants list with the same filters, each
  interview's applicant, and the Settings tab a setting lives on. `list_jobs` gives each
  listing's id.
- Faster applicant pages in large workspaces. The checks for a copied answer and a
  shared phone or inbox now use indexes instead of reading every answer and candidate
  (about a third of a second at 30,000 applicants, now under a millisecond), and
  J and K find the next applicant with one sorted read. The upgrade builds three
  indexes on start; on a big workspace that takes a few seconds once.
- The applicant, job and Applicants pages make their database reads side by side
  instead of one after another, and long lists no longer prefetch a page per row as
  you scroll.
- J and K no longer leave the loading skeleton up for up to ten seconds over an
  applicant who has already arrived.
- Security fixes from a review. Changing your email or password asks for your current
  password, and a new password signs you out of every other browser. The two-factor
  step allows fifteen codes per account an hour, however many sign-ins they're spread
  over. Emailed sign-in and reset links start with the public address saved in Settings,
  never the address a request claimed; with none saved they go to the server log. The
  addresses Recruited fetches for someone else (webhooks, an OAuth client's metadata
  document) are checked as the connection opens, so a name can't switch to a private
  address after the check. Files need two-factor set up where the workspace requires it,
  public posts are read only up to their limit, client registration is rate limited, and
  pages send Strict-Transport-Security over https. zod moves to version 4.
- Sleep when idle: an owner setting (Settings, Health, or `update_company`) that pauses
  the background jobs after four quiet minutes, so a host that stops idle apps, such as
  Railway's Serverless, can stop this one. Off by default. See the hosting guide.
- Usage and cost on the Health tab and in `instance_health`: the app's memory, the
  database's size, files per workspace, and a monthly estimate at Railway's rates.
- The "Hiring with recruited.tools" line at the foot of apply, careers and every other
  public page is now a link to recruited.tools. It carries the kind of page it came
  from, never a slug, token or anything about the applicant.
- Sign in without a password: an emailed one-time link, once the owner's mailbox is
  connected, and Continue with Google, once the instance's owner adds a Google OAuth
  client under Settings, Advanced (`set_google_sign_in`). Both sign in existing
  accounts only. Password reset links now go by email too when a mailbox is connected.
- Delete a whole workspace, teammates' accounts included, from Settings, Advanced, or
  with `delete_workspace` after a dry run. It asks for the company name typed back.
- Connect Claude in one click: Settings, Claude has an Add to Claude button, and
  Claude signs in with OAuth (you press Allow) instead of holding a URL with a key
  in it. Signed-in connections are listed there with Disconnect. The connection
  URL still works for other clients and for instances Claude can't reach.
- Five workflow buttons (morning brief, post a role, review applicants, prepare
  for a call, message applicants) open a Claude chat with the ask typed.
- Tool answers about a job, an applicant or an interview carry `screen`, the page
  to open, so Claude can link you straight there.
- Instructions for a Claude Project for hiring, with a copy button, in Settings,
  Claude and in the manual.
- A hiring plan on Jobs (`hiring_plan`): roles you mean to hire, with quarter, budget and
  headcount, and where each stands. A job made from a line links to it.
- Owner sign-off, off by default (`update_company` approvals, `decide_approval`): while
  it's on, a teammate's new job, extended offer or plan line waits for the owner, and a yes
  applies it.
- A pay-range reminder on jobs whose location requires one by law, and a warning on an
  offer outside the job's range.
- Points per answer on yes/no, choice and number questions, totalled on the applicant and
  in the list. Points sort; they never decide.
- A talent-pool box on the apply page; someone who leaves it unticked is never offered
  again. Earlier applicants show as "not asked".
- Form drop-off: anonymous daily counts of who opened, started, reached each question and
  sent, on the job page and in `get_form`. The apply page's notice says so.
- Interview kits per round (`update_job` interview_kits), shown to interviewers on their
  scorecard link.
- Blind debrief: on an interview with a panel, verdicts stay hidden until everyone has
  filed; `debrief` then shows them side by side and records the team's call.
  `record_scorecard` no longer needs interviewer when the card is your own.
- No-shows: `schedule_interview` with status NO_SHOW and offer_times opens the next round
  on a fresh booking link.
- WhatsApp and SMS drafts through the owner's own Twilio account (`set_text_messaging`),
  off unless connected, sent only when you press Send.
- 30, 60 and 90-day check-ins after a hire (`record_check_in`), in the daily brief, with
  retention per listing in `listing_report`.
- New tables: PlanLine, Approval, CheckIn, FormFunnel, Texting. New columns have defaults.
- A setup wizard: four short questions (company, kind of role, pay and hours, boards)
  and you have a live apply link, with no Claude needed. A fresh instance's owner lands
  on it after setup; **Post a role** on Jobs opens it again.
- Help on every screen (the **?** in the corner) and a 60-second tour of Jobs.
- Jobs has a new top and a **Post your first role** card while the workspace has no
  role of its own. An applicant's page opens on their story so far: how they found you,
  how they answered, what was decided, who met them, where it's going.
- Drawings on empty screens, and the landing page's motion in the app: a slow glow
  behind the top of Jobs, titles that settle in, and a light that follows the pointer
  on cards. Reduced motion turns all of it off.
- Install Recruited as an app on your phone or computer, and turn on an alert on that
  device whenever an applicant is marked A-tier (Settings, Account). Interviewers
  don't get them.
- A Chrome extension that adds the person on the page you're looking at to a role. It
  comes with each release as `recruited-extension.zip`; Settings, Claude makes its link.
- Applicants' pages are dark by default, in the brand's own look. To keep them light, set
  Settings, Company, **How applicants' pages look**, or `update_company`'s
  `public_theme`.

## 0.3.0 — 14 December 2026

- A voluntary demographics survey for US roles, offered after applying and kept apart
  from the application. Only the owner sees it, and only as counts
  (`demographics_report`), with groups under five hidden.
- Apply pages in Spanish or Filipino: a listing's `language` sets the page's own
  wording, privacy notice and field errors. Answers are stored as before.
- A question bank: add a question from your other jobs' forms when you edit a form, or
  ask Claude for the ones you used last time (`question_bank`).
- Blind review: a stand-in for each name, and no contact details, on Applicants, the
  board and the applicant page while you rank.
- After the hire: a hired applicant's page lists what's left (offer accepted, start date,
  welcome sent, job closed, everyone else told), worked out from the record. The brief
  lists recent hires with steps left.
- Always-hiring roles: a hire doesn't fill an evergreen job.
- Referral links: each teammate's own copy of an apply link, credited on the applicant's
  page and counted per person in the listing report.
- A talent pool: an open job's page lists strong past applicants from your other jobs
  who weren't hired, with Add to this job (`talent_pool`).
- Merge two applicants who are one person under two addresses, from Worth a closer look
  or with `merge_applicants`. The second address stays on the person, so their replies
  still file.
- A job feed: your careers page at `/feed.xml`, in Indeed's XML format, for boards and
  aggregators that read one. Settings shows the address.
- Recent from Claude downloads as a CSV of the last 100 changes.
- An offer page for the applicant. Each offer version has a link where they read the
  terms (once it's extended) and accept by typing their name, or decline. The answer
  shows on their page and in the brief; hiring them stays your step.
- Send later. A draft can go at 9am the applicant's time (Send at 9am their time, or
  `send_message` with `send_at`), or at an exact time up to 30 days ahead.
- Applicants can withdraw from their status page. They move to Rejected, interviews
  still to come are cancelled, and the brief and the applicant's page say so.
- I posted it: mark a listing live from the job's page and keep its address on the
  board.
- The daily brief suggests applicants who passed every must-have for the screening form,
  until an invite is drafted.
- Replies. Give the mailbox's IMAP server (Settings, Mailbox, Replies, or `set_mailbox`
  with `imap_host`) and what applicants write back is filed under their application
  every fifteen minutes, quoted history cut, beside what you sent them. Recruited reads
  the inbox read-only and keeps only mail from applicants. The daily brief lists them.
- The daily brief can come by email. Under Settings, Account, or with `set_brief_email`,
  each person picks the hour in their own time zone, and gets what needs them that day
  from the workspace's mailbox. Hiring managers and interviewers get their own
  interviews and scorecards. A quiet day sends nothing.
- Slack and webhooks. The owner can post to a Slack channel, or send signed JSON to any
  https address, when someone applies, lands in A tier, moves stage, is hired or picks
  an interview time (`set_webhooks`, or Settings, Mailbox). Only names, the job, the
  stage or tier and a link leave; never contact details or answers.
- On a phone, a role's pipeline stacks its stages into one list, and the header gains
  Find and the theme switch. The stage and snooze menus on an applicant's page no longer
  clip their text. Undo stays up while you hover or tab to it, and the keys list hands
  focus back when it closes.

- Compare two or three applicants side by side from the bar on Applicants, answers lined
  up by question. Print an applicant's packet (details, answers, scorecards, notes) or
  save it as a PDF from their page.

- Add someone by hand from a role's page: paste their resume or profile and the name,
  email, phone and links fill in. Snooze an applicant off Today and the daily brief until
  a date, from their page or through Claude (`snooze_applicants`). Write @ and a
  teammate's first name in a note and it shows on their Today. A migration adds a snooze
  date to applications and an author and mentions to notes.

- An applicant's page and a job's page read everything they need at once instead of
  one query after another. Video answers and pictures load when you scroll to them,
  with the first frame of each video as its picture, and seeking in a video reads only
  the part you jump to.
- Finding someone by part of their name or email stays quick with thousands of
  applicants: a migration adds search indexes where the database allows it (if your
  Postgres refuses the `pg_trgm` extension, it carries on without them).
- Settings, Health lists slow database queries (500 ms or more) from the last week, as
  the statement without any of its values. Calls to the MCP endpoint and the apply
  form answer with a `Server-Timing` header saying how long the database took.
- The apply page loads about 60% less of its own JavaScript: the camera recorder loads
  only on a form with a video question.
- Applicants no longer stops at 200 people: Next below the list carries on with the same
  filters, and J and K walk the whole list, not only its first 500. The next applicant's
  page is fetched ahead, so J lands at once. Claude pages too (`list_applications` with
  `cursor`), and `compact` returns shorter rows for long lists.
- An applicant's page has a History: when they applied, each form, every stage move,
  tier decision, message, note, interview, scorecard, offer and reference, in one list,
  newest first. Ask Claude "what's happened with Ana" and `get_application` with
  `timeline` gives it the same list. A hiring manager's leaves out messages and offers.
- Jobs: a two-week sparkline of who applied on each role's card, and the report and
  Recent from Claude fold away and stay folded. Dates show the full date and time in your
  time zone on hover, and every provenance mark explains itself on hover.
- The bar for ticked applicants also sets a tier and archives, and a bulk move, tier or
  archive can be undone for a few seconds. Claude can do the same: `set_tier` takes
  `application_ids`, and a new `archive_applications` takes people out of every list
  without deleting them, or brings them back.
- On an applicant's page, 1, 2 and 3 set the tier, S goes to the stage, N to a new
  note, and ? lists the keys.
- Interview invites carry a calendar file when they're sent from your mailbox, so the
  applicant's mail app offers to add the time. When an applicant picks a time on their
  booking link they get a confirmation with the same invite (while receipts are on),
  and the booking page lets them download it. Each interview with a time has an Add to
  calendar link for your team.
- Reminders: turn them on under Settings, Mailbox (or `set_mailbox` with `reminders`)
  and each applicant gets one email the day before an interview with a time. It repeats
  the agreed time and place in their own time zone and adds nothing else. Off by
  default.
- Message templates: save the wording you send again and again (a rejection, a
  screening invite) under Settings, Templates, or by telling Claude "save this as my
  rejection". Draft from one on an applicant's page, from the bar on Applicants, or
  through Claude (`save_message_template`, `draft_messages` with `template_id`). Four
  plain starters are one press away. A template only makes drafts; nothing is sent.
- Applicants filters by role, stage, tier, must-haves and order, comes back to your last
  filters in this browser, and saves a filter as a named view ("A tier, not yet
  screened"). J and K on an applicant's page walk the filtered list. A migration adds
  one column for the views.
- ⌘K or Ctrl+K opens a quick switcher: find an applicant, a job, a page or a Settings
  tab by typing, and open it with Enter. A moon or sun in the sidebar switches between
  light and dark, kept per browser. Both are in a new manual page, Getting around the app.
- Duplicate a job from its page, or ask Claude to copy it (`create_job` with `copy_from`):
  the description, rubric, stages, form and draft listings come across, nobody who
  applied does.
- An applicant's page says when something is worth a closer look: a written answer word
  for word the same as another applicant's, the same phone number or email inbox as
  someone under another name, or an earlier name on the same email. Each says what was
  seen and its innocent reading; nothing changes a tier or a stage. Claude gets the same
  as `signals` in `get_application`.
- A job's listings suggest the one change to make next, judged on cost per A-tier
  applicant: wait while the numbers are small, pause a listing that costs twice as much
  as the leader on the same board, or test a new variant against the leader. Claude gets
  the same as `nextTest` in `listing_report`.
- A work-sample answer shows how long the applicant spent in its box, how much of it
  typing, and how long they were away from the page. It counts the box only, so
  drafting elsewhere doesn't show; `get_application` returns it as `timeSpent`.
- A page that takes a moment shows its outline while it loads, instead of looking
  stuck on the last one. A page that fails says so with a way back and a reference the
  owner can find under Settings, Health, where page failures are now
  recorded too. A dead link answers with its own page rather than the framework's.
- Find an applicant by name, email or role on Applicants, and step through them with
  J and K, or Previous and Next.
- An applicant's page opens with a bar for the tier and the stage that stays on screen.
  A tier click or a stage move, there or on the board, can be undone for a few seconds.
- Write and edit an application form in the app, make a listing from a job's page, and
  give a new role its pay, type and place, without Claude.
- An application in progress is kept on the applicant's device until they send it, so a
  refresh or a dropped connection doesn't lose it. The apply page is shorter on phones.
- Settings, Advanced, Download a backup: the whole workspace in one file, which you can
  restore into an empty workspace on any instance. Apply links keep their address.
- Start a role from a starter (customer support, operations VA, bookkeeper, software
  engineer, sales): the description, a short form, what makes an A and draft listings
  in one step. Pay, hours and must-haves stay yours to set.
- Jobs shows the last 90 days: how far people get, where they wait, time to hire and
  where people come from. Ask Claude (`hiring_report`) for one role or another window.
  Stage moves are recorded from this release on, so earlier moves aren't timed.
- The apply form works better with a screen reader: every question names its field,
  errors are tied to the field they're about and read out, and a failed send moves
  focus to the first one. Faint text and the primary button's hover meet WCAG AA
  contrast. The browser tests now run axe against a form with every kind of question.
- A manual in `docs/`: quickstart, hosting (it was `docs/DEPLOY.md`), connecting Claude,
  how answers are recorded, your team, applicants' data, troubleshooting, and a reference
  for every tool, generated from the tools themselves.
- The form's notice links to `/how-forms-work`, a page on your own instance that tells
  applicants what the form records and what it doesn't.
- A teammate's first visit opens with what their role can do and their own Connect
  Claude step.
- Each job's page suggests the one thing worth asking Claude next: write the form, rank
  the new applicants, draft rejections for the C tier, or screen the A tier.
- Settings, Claude has setup steps for Claude, Claude Code, ChatGPT, Cursor, VS Code,
  Windsurf and any other MCP client, filled in with your URL when you make one.
- An applicant who also applied to another role says so, with a link. `get_application`
  returns it as `alsoAppliedTo`; a hiring manager sees only the roles they were given.
- Jobs and the navigation count in the database instead of loading every applicant, and
  four new indexes cover what the app filters on most.
- A double tap on Send, or a retry after a lost connection, no longer tells an
  applicant they've already applied: the form sends one id with every try, and the
  first post stands. No second receipt goes out.
- Sign-ins renew as you use them and end after 14 days without use, or 90 days after
  you signed in. Settings, Account lists where you're signed in and can sign out
  everywhere else.
- Every card on a job's board has a Move to… menu, so you can move someone without
  dragging, from the keyboard too, and undo it like a drag.
- For contributors: `npm run lint` (Next's rules and the rules of hooks) is in the
  gate, and every pull request now builds the image, starts it with
  `docker-compose.yml` on an empty database and lists its tools over MCP.
- Jobs has Recent from Claude for owners and recruiters: the last changes anyone's
  connected assistant made, who made them, what they touched, and any that didn't go
  through. Reads aren't listed. The workspace keeps the last 500.
- Two-factor sign-in with an authenticator app, under Settings, Account, with ten
  one-time recovery codes. The owner can require it for the whole team under Settings,
  Team; anyone without it sets it up first, and their Claude connection waits until
  they have. A password reset still asks for the code.
- The application form editor says it saved on a role's first form, instead of
  sometimes closing before it could.
- The hosting page says what an instance costs to run on Railway, on a small VPS and on
  Render, and why Render's free tier doesn't fit.
- A reference link and a booking link stop taking answers once their job is archived,
  and a shared answers link (`/s/`) no longer shows which file someone uploaded.
- Settings has a Health tab of its own for the instance's owner: the database, every
  background job's last run, errors and the version. When the server catches 20 or more
  errors in an hour, it emails the owner through their connected mailbox, at most once
  a day.
- Settings, Advanced can upload the workspace's backup, files included, to a bucket you
  own every night: Cloudflare R2, AWS S3, Backblaze B2 or anything else that speaks S3.
  It tests the bucket before saving and shows the last upload and any error. Claude sets
  it up with `set_offsite_backup`.
- For contributors: every `v*` tag now publishes a GitHub release from its changelog
  section, which is what Settings, Health checks for. `node tools/release.mjs 0.4.0`
  cuts one, and a monthly workflow opens an issue when changes have waited three weeks.
  The probe runs a restore drill: the sample workspace through a backup and a restore,
  then compared record by record. The gate adds a load test on the apply route, and screenshot comparisons of Jobs, a job's board, Applicants and one applicant.
- The same email sent from two pages at the same moment no longer gets a server error
  on one of them; the second is told they've already applied. A double tap on Send no
  longer tells someone they've already applied when the first tap lands a moment
  earlier. The load test found both.
- Runs on Next.js 16, which builds with Turbopack. Nothing changes for you; an upgrade
  is the usual pull or redeploy.
- Runs on Prisma 7, which reaches Postgres through the `pg` driver instead of an engine
  binary. A page now gives up on an unreachable database after 5 seconds instead of
  waiting. `DATABASE_URL` is still the one setting; a local `.env` is still read.

## 0.2.0 — 4 December 2026

**First run**

- A fresh instance opens a setup screen instead of printing a password to the log. You
  choose your own email and password and name your company; it asks for a one-time code
  the server prints on start, so nobody else can claim a new instance first.
- A public address setting. Every link Recruited hands out starts with it, and Settings
  warns when it's localhost or plain http.
- A getting-started checklist on Jobs, and Copy and Open in Claude beside every
  suggested prompt.
- Settings is split into tabs (Claude, Company, Mailbox, Team, Account, Advanced), and
  says whether Claude is connected. Advanced has a health card.
- A listing can't go live until the company has a name.

**Hosting**

- A published image for amd64 and arm64 at `ghcr.io/shifulaboratories/recruited`,
  smaller than the old one, running as an unprivileged user. Compose now pulls it.
- `/api/health` for health checks. Node 22.
- A background loop that retries receipts the mail server refused (three tries) and
  runs the daily retention sweep even on a host that restarts often.
- An optional HTTPS overlay for Compose (`docker-compose.https.yml`).
- Settings says when a newer release is out.

**Security**

- Sign-in is rate limited.
- Session and Claude connection tokens are stored as hashes. Nobody is signed out and no
  connection breaks, but Settings now shows the connection URL in full only when it's made.
- Security headers on every page; uploaded documents download instead of opening.

## 0.1.0 — November 2026

The first version: jobs, listings per board, application and screening forms with
provenance, applicants, interviews, offers, mail from your own mailbox, teams, the
careers page and data rights, all over MCP.
