<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/github-graphics/banner-dark.png">
  <img alt="recruited.tools: hire from a conversation, know who wrote the answers" src="brand/github-graphics/banner-light.png">
</picture>

<p align="center">
  <a href="https://github.com/shifulaboratories/Recruited/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/shifulaboratories/Recruited?color=0075BA&label=release"></a>
  <a href="https://github.com/shifulaboratories/Recruited/actions/workflows/gate.yml"><img alt="Gate" src="https://github.com/shifulaboratories/Recruited/actions/workflows/gate.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-17181C"></a>
  <a href="docs/connect.mdx"><img alt="Works over MCP" src="https://img.shields.io/badge/MCP-any%20assistant-7C54CD"></a>
</p>

<p align="center">
  <a href="https://recruited.tools">Website</a> ·
  <a href="docs/quickstart.mdx">Quickstart</a> ·
  <a href="docs/hosting.md">Self-host</a> ·
  <a href="https://recruited.tools/enterprise/">Enterprise</a> ·
  <a href="https://recruited.tools/free/">Free tools</a> ·
  <a href="docs/tools/">Tool reference</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

# Recruited

An open-source applicant tracking system for small teams hiring their first people, built to run from a conversation over MCP. It's the employer-side sibling of [Hired](https://github.com/shifulaboratories/Hired).

You tell Claude what you're hiring for. It writes the job, an application form, and a listing for each board you post on, each in that board's format with its own apply link. Applicants fill in the form, and every written answer records how it got there: typed, pasted, or filled in some other way, plus a "likely written with AI" label when the writing shows the usual signs. You read the pipeline in the app, or ask Claude who's worth a call.

Run your own copy for free with the [hosting guide](docs/hosting.md), or have [our team set it up, build it around how you hire and run it for you](https://recruited.tools/enterprise/).

<p align="center">
  <img alt="An applicant types one answer and pastes another on the apply page; the applicant screen then shows the first as typed and the second as pasted" src=".github/readme/apply-to-provenance.gif" width="860">
  <br><sub>One answer typed, one pasted, then the same application from the hiring side. Sample data.</sub>
</p>

## See it

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/jobs-dark.webp">
        <img alt="The Jobs screen: what needs you today, open roles and the last 90 days" src=".github/readme/jobs-light.webp">
      </picture>
      <p><b>Today.</b> What needs you, each role's funnel, and where applicants come from.</p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/board-dark.webp">
        <img alt="A job's pipeline board with applicants in stages, each card showing a tier and how their answers arrived" src=".github/readme/board-light.webp">
      </picture>
      <p><b>The board.</b> Drag a card to move it. Every card shows its tier and how the answers arrived.</p>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/marco-dark.webp">
        <img alt="One applicant: their answers with a pasted passage highlighted in amber, Claude's proposed tier with its reason, and follow-up questions for the call" src=".github/readme/marco-light.webp">
      </picture>
      <p><b>One applicant.</b> Pasted text is highlighted in amber and likely AI writing in violet, with what the browser saw written out. Claude proposes a tier with a reason you can check; you decide.</p>
    </td>
  </tr>
</table>

## What's in it

- **Board guides** for LinkedIn, Indeed, OnlineJobs.ph, Wellfound, Upwork and your own careers page. Claude reads the guide before writing each listing, and the listing is checked against it.
- **One apply link per listing.** Two listings of one job on one board are an A/B test, compared on applicants who met the must-haves rather than raw volume.
- **Forms** with must-have questions, file questions, work samples and short video answers, plus screening forms sent to a shortlisted applicant on a personal link.
- **Answer provenance.** The form counts characters by how they arrived and stores counts and timings, never keystrokes. The form tells applicants what it records. Style signals are a weaker hint and always say "likely".
- **Tiers and ranking.** Claude proposes A, B or C following the job's rubric, with a reason. A tier you decided is never overwritten, and nothing declines anyone automatically.
- **Messages from your own mailbox**, interviews with scorecards, self-booking in the applicant's time zone, references, and offers kept as versions.
- **Importing** applicant exports from Indeed, LinkedIn or a spreadsheet, without adding anyone twice.
- **Your team.** Recruiters, hiring managers and interviewers each sign in and connect their own Claude, which reaches only what their role does.
- **A sample workspace** to look around before posting a real role, removed in one step.
- **69 MCP tools and 5 prompts** (`morning_brief`, `prepare_for_call`, `post_a_role`, `review_applicants`, `message_applicants`). The [tool reference](docs/tools/) documents every argument.

## Connect your AI

Sign in, open **Settings**, Claude, press **Add to Claude**, then **Allow**. (On an instance Claude can't reach, copy the connection URL from the same tab instead.) Then try:

> I'm hiring an operations VA, full time, PHP 30–40k a month. Post it on OnlineJobs.ph and LinkedIn.

> Who from this week is worth a call?

Any assistant that speaks MCP works the same way; [connect](docs/connect.mdx) has the steps for each.

## Run it

`DATABASE_URL` is the only setting. With a Postgres you already have:

```bash
docker run -d -p 3000:3000 -e DATABASE_URL="postgresql://…" ghcr.io/shifulaboratories/recruited:latest
```

Open port 3000 and the setup screen makes your account, using a setup code the container prints to its log. `docker compose up -d` brings its own Postgres, and `railway.json` deploys it on Railway; both are in the [hosting guide](docs/hosting.md).

<details>
<summary>From source</summary>

Postgres and Node 22 or later.

```bash
echo 'DATABASE_URL="postgresql://…/recruited"' > .env
npm install
npx prisma migrate deploy
npm run build && npm start
```

Open http://localhost:3000. `npm run dev` skips the setup code that `npm start` prints to the terminal.

</details>

## Working on it

Read [CLAUDE.md](CLAUDE.md) first. The plan is in [docs/PLAN.md](docs/PLAN.md), the brand in [brand/BRAND.md](brand/BRAND.md), and security reports go through [SECURITY.md](SECURITY.md).

License: AGPL-3.0.
