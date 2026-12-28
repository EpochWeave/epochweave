# Go-live checklist

What must be true before a client's real data goes into EpochWeave, who does it, and what one
simple hosting setup costs (WP-45). How to install is in [hosting.md](hosting.md); the longer-term
targets are in [launch-criteria.md](launch-criteria.md).

## Done in the code (WP-45)

- [x] Production images for the API, worker, console API, web app and console
      (`infra/production/Dockerfile`), started together by `infra/production/compose.yml`.
- [ ] The images built and the whole stack started and used in CI (`infra/production/smoke.sh`, run
      by `.github/workflows/images.yml`): HTTPS, headers, health, sign-up, joining by invitation,
      the console owner, and a backup restored into a fresh database. The same checks pass against
      the production bundles without containers; tick this when the workflow is green.
- [x] HTTPS for both names, with certificates got and renewed by Caddy; security headers (HSTS,
      content security policy, no framing, no sniffing). The content security policy was checked
      against the built web app: no page was blocked.
- [x] Secrets only in one root-only settings file on the server (`.env.example` lists them);
      production refuses to start without them.
- [x] Database migrations when the API starts, under a lock; separate database logins for the
      owner (not a superuser), the runtime (under row-level security) and backups.
- [x] Health checks on every container, restarts when they fail, JSON logs with rotation.
- [x] A checked backup every night, kept 60 days, copied off site, with an alert when one fails
      or does not happen, and a disk-space warning.
- [x] A restore tested from a real backup file into a fresh database with an empty permission store:
      the same people, permissions and records come back (`infra/production/restore.sh`).
- [x] Modules run as built JavaScript in production; test modules are left out of the images.

## Your steps

- [ ] Rent the server and point the two DNS names at it ([hosting.md](hosting.md)).
- [ ] Register the domain if you do not have one.
- [ ] Open the mail provider account, verify your sending domain (SPF and DKIM), and put the SMTP
      address in `.env`.
- [ ] Open the off-site storage account and bucket, and put its keys in `.env`.
- [ ] Make the healthchecks.io check (`BACKUP_PING_URL`) and the uptime monitor.
- [ ] Fill in `.env`, start the stack, make your console login, turn sign-up off.
- [ ] Set `CONSOLE_ALLOWED_IPS` to your own address or VPN, if you have a fixed one.
- [ ] Run one backup and one restore on the server yourself (one command each, in hosting.md),
      and time the restore.
- [ ] Ask for a password reset for your own account to see that mail arrives.
- [ ] Publish terms, a privacy notice and a data processing agreement for clients (see
      launch-criteria.md: Legal).

## Open risks to decide on

- [ ] **WP-36, narrower database logins.** The worker and the console API still connect with the
      owner login, which owns every table, because workflow steps can change metadata (DDL). Row-level
      security still separates workspaces for every runtime query. Narrowing it means a separate
      service for metadata changes. Deferred on 2026-12-26 (ADR 0043): decide before real client
      data goes in whether to accept this for the first clients.
- [ ] **One server.** The database, the services and the newest backups share one machine. With
      off-site copies on, losing the server loses at most a day of data (the time since the last
      nightly backup) and the time to rebuild (about an hour). Continuous backups (WAL archiving)
      would bring that down to minutes; add them when a client needs it.
- [ ] **Images are built on the server.** The first build takes 10 to 20 minutes. Building
      images in CI and pulling them is the next step when releases become frequent.

## Cost of one simple setup

Prices checked on 26 December 2026, excluding VAT.

| What             | Choice                                                                                     | Monthly                             |
| ---------------- | ------------------------------------------------------------------------------------------ | ----------------------------------- |
| Server           | Hetzner Cloud CPX22: 2 AMD vCPUs, 4 GB, 80 GB NVMe, Helsinki, IPv4 included, 20 TB traffic | €16.99                              |
| Server snapshots | Hetzner backups add-on (optional; the nightly database backups do not need it)             | from €1.10                          |
| Off-site backups | Backblaze B2: $6.95 per TB a month, first 10 GB free                                       | $0 at first (a few GB)              |
| Mail             | Brevo free plan: 300 emails a day                                                          | $0                                  |
| Backup alerts    | healthchecks.io Hobbyist: 20 checks                                                        | $0                                  |
| Domain           | `.co.ke` at a registrar such as Dynadot: $14.62 a year                                     | about $1.22                         |
| **Total**        |                                                                                            | **about €17 to €19, plus about $1** |

What it is sized for: the services use about 150 MB of memory each when idle (measured locally), so
4 GB leaves room for Postgres and a handful of client workspaces. Resize to the CPX32 (4 vCPUs,
8 GB, €30.49 in Helsinki) from Hetzner's console when memory or response times say so; the disk and
data stay. Hetzner's cheaper CX plans were listed as unavailable when checked, and its prices rose
twice in 2026, so check the current price before ordering.

Sources:

- [Hetzner Cloud regular performance plans](https://www.hetzner.com/cloud/regular-performance)
  and [cost-optimized plans](https://www.hetzner.com/cloud/cost-optimized)
- [Backblaze B2 pricing](https://www.backblaze.com/cloud-storage/pricing)
- [Brevo free SMTP](https://www.brevo.com/free-smtp-server/)
- [healthchecks.io pricing](https://healthchecks.io/pricing)
- [Dynadot .co.ke pricing](https://www.dynadot.com/domain/co.ke)
