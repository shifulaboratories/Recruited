# Security

Recruited holds personal data about people who applied for a job, so a problem in it
matters to them more than to anyone.

## Reporting a problem

Use GitHub's private vulnerability reporting on this repository (Security, Report a
vulnerability). Please don't open a public issue. Say what you found, how to reproduce
it, and what someone could do with it. You'll get an answer within a week.

Only the newest release is supported. If you run an instance, upgrade with
`docker compose pull && docker compose up -d`, or redeploy on Railway.

## What's in scope

- Anything that lets one workspace read or change another's data, or a teammate reach
  more than their role allows.
- The public pages: `/apply/`, `/f/`, `/ref/`, `/book/`, `/s/`, `/careers/`, `/status/`,
  `/score/` and `/join/`.
- The MCP endpoint and its connection tokens, sign-in, sessions and setup.

## What the app already does

- Session and connection tokens, reset links and invites are stored only as SHA-256.
- Sign-in, password resets and every public form are rate limited per address.
- Pages send a Content-Security-Policy, refuse framing, and keep personal links out of
  Referer. Uploaded files are served with their own sandboxing policy.
- A fresh instance can be set up only with a code printed to the server's log.
