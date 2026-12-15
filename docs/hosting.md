---
title: "Hosting"
description: "Run Recruited on Railway, with Docker, or anywhere Node and Postgres run, and keep it backed up."
icon: "server"
---

Recruited needs Node 22 or later and a Postgres database. `DATABASE_URL` is the only
setting. Every start applies any new migrations, and a start on an empty database
prints a setup code to the log, which the setup screen asks for before it makes your
account.
Uploaded files are stored in Postgres, so the app keeps nothing on its own disk and a
redeploy loses nothing.

Applicants open the apply and screening links from wherever you host this, so give it a
real domain with HTTPS before you post a listing. Set it as the public address in
Settings, Company, and every link Recruited hands out starts with it. Change it there if
the domain changes; listings you already posted on a board keep the old address until
you update them.

## What it costs

Recruited itself is free. What you pay for is somewhere to run it and its database. A
small team's instance is light: one Node process and a Postgres database of a few hundred
megabytes, most of it uploaded CVs. Prices as of December 2026; check the host's own
pricing page before you choose.

| Where | Roughly, per month | What to know |
| --- | --- | --- |
| Railway, Hobby plan | $5, which includes $5 of usage | A small instance and its database usually fit inside the included usage. Beyond it you pay for what you use. Easiest to set up. |
| A small VPS with Docker Compose (Hetzner, DigitalOcean and the like) | About $5 to $7 for 2 vCPUs and 4 GB | The cheapest for what you get. You keep the server updated and set up backups yourself. |
| Render | A paid web service and a paid database | The free tier doesn't fit: a free database is deleted 30 days after it's made, after a 14 day grace period, and has no backups. |

Whichever you pick, budget for backups too (see below); a database host's own snapshots
are usually a small extra.

## Railway

1. In Railway, create a project from this GitHub repository (or your fork of it).
2. Add a Postgres database to the project.
3. On the app's service, add the variable `DATABASE_URL` with the value
   `${{Postgres.DATABASE_URL}}`.
4. Under Settings, Networking, generate a domain (or add your own).
5. Open the domain. Recruited opens its setup screen: your name, email, password,
   company and the address applicants will use. It asks for a setup code, which is in
   the service's Deploy Logs on the line "setup code:". The code is there so nobody
   else can claim a fresh instance first, and it changes on every restart until setup
   is done.

If you lose the password later, ask Claude for a password reset link while it's connected,
or use "Forgot your password?" on the sign-in page: the link it makes is printed to these
same logs. Links work once, for an hour.

`railway.json` sets everything else: Nixpacks runs `npm run build`, the start command
applies migrations before starting, and the healthcheck waits for `/api/health`, which
answers 200 once the database does and says whether every migration is applied. Railway
builds with Nixpacks rather than the Dockerfile on purpose; see the comment at the top
of `docker/Dockerfile`.

### Sleeping when idle

Most of a small instance's bill is the app holding about 200 MB of memory around the
clock, which is roughly $2 a month at Railway's rates whether anyone uses it or not.
Railway can stop a quiet service and start it again on the next request; it calls this
Serverless. To use it:

1. In Recruited, Settings, Health, turn on **Sleep when idle** (or ask Claude to). After
   four minutes with no requests, the background jobs pause instead of checking the
   database every five minutes, which is what would otherwise keep the app awake.
2. In Railway, on the app's service, Settings, Deploy, turn on **Serverless**, then
   redeploy. Railway applies it to the next deployment, not the running one.

What changes: the first request after a sleep takes a few seconds while the app starts,
and Railway notes that it can answer 502 once. Anything scheduled waits until the app is
next awake: a message you scheduled to send later, interview reminders, the daily
brief, the nightly offsite backup. They all run within a minute of waking. If you rely
on them, have something request `/api/health` every hour (an uptime checker works), and
the app wakes, runs what's due and goes back to sleep. Leave the database awake; it
holds the data and costs well under a dollar a month at this size.

Settings, Health, Usage and cost shows what the instance holds and an estimate of its
monthly cost at Railway's rates. Railway's own usage page is the real figure.

## Docker

You need `docker-compose.yml` from this repository, nothing else. Give the database
its own password first; the file's default is fine on your laptop and wrong anywhere else:

```bash
curl -O https://raw.githubusercontent.com/shifulaboratories/Recruited/main/docker-compose.yml
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" > .env
docker compose up -d
docker compose logs app | grep "setup code"    # then open http://localhost:3000/setup
```

That pulls the published image (`ghcr.io/shifulaboratories/recruited`, for amd64 and
arm64, so a Raspberry Pi or an Apple-silicon Mac works) and starts it on port 3000 with
a Postgres 16 beside it, data in the `db-data` volume. `docker-compose.yml` lists the two
optional variables (`POSTGRES_PASSWORD`, `PORT`). To upgrade:

```bash
docker compose pull && docker compose up -d
```

Migrations apply on start. The image runs as an unprivileged user and checks its own
health at `/api/health`. `:latest` is the newest release; Settings, Health says when a
newer one is out, and [the changelog](https://github.com/shifulaboratories/Recruited/blob/main/CHANGELOG.md)
says what's in it. To follow main between releases instead, use `:main`, which is rebuilt nightly when main has changed.

To run only the image against a database you already have:

```bash
docker run -d -p 3000:3000 -e DATABASE_URL="postgresql://…" ghcr.io/shifulaboratories/recruited:latest
```

To build it yourself from a checkout: `docker build -f docker/Dockerfile -t recruited .`

### HTTPS with Compose

Applicants need an https address, and some browsers won't record a video answer
without one. If this machine has a domain pointed at it and ports 80 and 443 open,
the overlay adds Caddy, which gets and renews a certificate by itself:

```bash
echo "DOMAIN=hire.yourcompany.com" >> .env
docker compose -f docker-compose.yml -f docker-compose.https.yml up -d
```

Then set `https://hire.yourcompany.com` as the public address in Settings, Company.

## Anywhere else

```bash
npm ci
npm run build
npm start          # prisma migrate deploy && next start
```

Set `PORT` if the host expects a port other than 3000.

## Backups

To delete a workspace and everything in it, the owner uses Settings, Advanced, Delete this workspace, typing the company name to confirm (Claude can do it with `delete_workspace`, after a dry run). It takes the teammates' accounts with it. On an instance left with nobody, the first-run setup screen comes back with a new code in the server log. Download a backup first if you might want any of it.

Everything Recruited keeps, uploaded files and video answers included, is in the one
Postgres database, so backing up the database backs up everything.

**On Railway**, open the Postgres service, then its Backups tab, and add a daily
schedule. Railway keeps volume backups on the schedule you pick and restores one from
the same tab. The tab also offers point-in-time recovery, which restores the database to
any moment in roughly the last four weeks. See Railway's
[backups](https://docs.railway.com/volumes/backups) and
[point-in-time recovery](https://docs.railway.com/volumes/point-in-time-recovery) pages.

**With Docker Compose**, the `backup` service in `docker-compose.yml` writes a dump to
`./backups` once a day, named by date, and keeps the last 14. Copy that folder somewhere
off the machine, because a backup on the same disk goes with the disk. To restore a dump
into a fresh install:

```bash
docker compose up -d db
docker compose exec -T db pg_restore --clean --if-exists --no-owner \
  -U recruited -d recruited < backups/recruited-2026-11-19.dump
docker compose up -d
```

**Anywhere else**, run `pg_dump --format=custom` against `DATABASE_URL` on a schedule
and restore with `pg_restore`, as above.

**A backup that doesn't depend on the host.** Settings, Advanced, Download a backup
saves your whole workspace as one JSON file: jobs, listings, forms, applicants, answers
with how they arrived, files, messages, interviews, scorecards, offers and references.
It's also how you move between hosts, say from Railway to your own server: set up the
new instance, then Settings, Advanced, Restore a backup. It restores only into a
workspace with no jobs, so it can't overwrite anything, and apply links keep their
address, so links already posted on job boards keep working once you point the domain
at the new host. A backup leaves out credentials and accounts: invite teammates, connect
Claude and connect the mailbox again afterwards. Claude can do the same with
`export_workspace` and `import_workspace`. A database dump is still the backup to keep
on a schedule; this one is for moving and for peace of mind.

**Every night, to a bucket you own.** Settings, Advanced, Nightly backup to a bucket
uploads that same file, uploaded files included, every 24 hours to any S3-compatible
bucket: Cloudflare R2, AWS S3, Backblaze B2. Make a bucket and a key that may write to
it, then fill in the endpoint, the bucket, the region (`auto` for R2) and the key.
Recruited uploads a small test file first and saves nothing if the bucket refuses it.
Settings shows the last upload and any error, and Back up now uploads one straight away.
Recruited never deletes from the bucket, so add a lifecycle rule there that expires
files after 30 days. Restore one the same way as a download. Claude sets it up with
`set_offsite_backup`.

| Service | Endpoint | Region |
| --- | --- | --- |
| Cloudflare R2 | `https://<account id>.r2.cloudflarestorage.com` | `auto` |
| AWS S3 | `https://s3.<region>.amazonaws.com` | the bucket's, e.g. `us-east-1` |
| Backblaze B2 | `https://s3.<region>.backblazeb2.com` | the bucket's, e.g. `us-west-004` |
