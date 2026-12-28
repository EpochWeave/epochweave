# Go-live checklist

What must be true before a client's real data goes into EpochWeave, who does it, and what one
simple hosting setup costs (WP-45). How to install is in [hosting.md](hosting.md); the longer-term
targets are in [launch-criteria.md](launch-criteria.md).

## Done in the code (WP-45)

- [x] Production images for the API, worker, console API, web app and console
      (`infra/production/Dockerfile`), started together by `infra/production/compose.yml`.
- [x] The images built and the whole stack started and used in CI (`infra/production/smoke.sh`, run
      by `.github/workflows/images.yml`): HTTPS, headers, health, sign-up, joining by invitation,
      the console owner, every event published, and a backup restored into a fresh database. First
      green on 2026-12-28 ([run](https://github.com/EpochWeave/epochweave/actions/runs/52334783619)).
- [x] HTTPS for both names, with certificates got and renewed by Caddy; security headers (HSTS,
      content security policy, no framing, no sniffing). The content security policy was checked
      against the built web app: no page was blocked.
- [x] Secrets only in one root-only settings file on the server (`.env.example` lists them);
      production refuses to start without them.
- [x] Database migrations when the API starts, under a lock; separate database logins for the
      owner (not a superuser, but it sees every workspace), the runtime (under row-level security) and backups.
- [x] Health checks on every container, restarts when they fail, JSON logs with rotation.
- [x] A checked backup every night, kept 60 days, copied off site, with an alert when one fails
      or does not happen, and a disk-space warning.
- [x] A restore tested from a real backup file into a fresh database with an empty permission store:
      the same people, permissions and records come back (`infra/production/restore.sh`).
- [x] Files and photos in private object storage outside the server, checked by content, with links
      that expire; mirrored off site every night and brought back by the restore (WP-47). Checked
      against SeaweedFS; the real provider is checked by your first photo.
- [x] Modules run as built JavaScript in production; test modules are left out of the images.

## Your steps

- [ ] Rent the server and point the two DNS names at it ([hosting.md](hosting.md)).
- [ ] Register the domain if you do not have one.
- [ ] Open the mail provider account, verify your sending domain (SPF and DKIM), and put the SMTP
      address in `.env`.
- [ ] Open the storage account for files, make the private bucket, its key and its CORS rule
      ([hosting.md](hosting.md#files)), and put them in `.env`.
- [ ] Open the off-site storage account and bucket at another provider, and put its keys in `.env`.
- [ ] Take a photo into a record from your own phone, on mobile data.
- [ ] Go through a list, a record and an approval on an iPhone: the tests only drive Chromium.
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
      owner login, because workflow steps can change metadata (DDL) and some work spans workspaces. It
      owns every table and has `BYPASSRLS`, so **this login can read and change every workspace**: a
      flaw in the code that uses it is not stopped by the database. The API holds it too. Row-level
      security still separates workspaces for every query of the runtime login. Narrowing it
      means a separate service for metadata changes. Deferred on 2026-12-26 (ADR 0043): decide before real client
      data goes in whether to accept this for the first clients.
- [ ] **One server.** The database, the services and the newest backups share one machine. With
      off-site copies on, losing the server loses at most a day of data (the time since the last
      nightly backup) and the time to rebuild (about an hour). Continuous backups (WAL archiving)
      would bring that down to minutes; add them when a client needs it.
- [ ] **Files are not scanned for viruses.** Programs, scripts, web pages, archives and documents with
      macros are refused, and documents are only sent as downloads. A scanner is an extra service to
      run; add one if clients exchange documents with strangers.
- [ ] **Images are built on the server.** The first build takes 10 to 20 minutes. Building
      images in CI and pulling them is the next step when releases become frequent.

## Cost of one simple setup

Prices checked on 26 and 27 December 2026, excluding VAT.

| What             | Choice                                                                                     | Monthly                             |
| ---------------- | ------------------------------------------------------------------------------------------ | ----------------------------------- |
| Server           | Hetzner Cloud CPX22: 2 AMD vCPUs, 4 GB, 80 GB NVMe, Helsinki, IPv4 included, 20 TB traffic | €16.99                              |
| Server snapshots | Hetzner backups add-on (optional; the nightly database backups do not need it)             | from €1.10                          |
| Off-site backups | Backblaze B2: $6.95 per TB a month, first 10 GB free                                       | $0 at first; $0.30 at 50 GB         |
| Files and photos | Cloudflare R2: $0.015 per GB a month, first 10 GB free, downloads free                     | $0 at first; $0.60 at 50 GB         |
| Mail             | Brevo free plan: 300 emails a day                                                          | $0                                  |
| Backup alerts    | healthchecks.io Hobbyist: 20 checks                                                        | $0                                  |
| Domain           | `.co.ke` at a registrar such as Dynadot: $14.62 a year                                     | about $1.22                         |
| **Total**        |                                                                                            | **about €17 to €19, plus about $1** |

Files: a phone photo is 2 to 5 MB, so the free 10 GB hold about 3,000. R2 is chosen for files because
people open them often and it does not charge for downloads. Backblaze B2 costs about half as much per
GB, with free downloads up to three times what is stored, and stays the off-site copy: two providers
hold every file.

What it is sized for: the services use about 150 MB of memory each when idle (measured locally), so
4 GB leaves room for Postgres and a handful of client workspaces. Resize to the CPX32 (4 vCPUs,
8 GB, €30.49 in Helsinki) from Hetzner's console when memory or response times say so; the disk and
data stay. Hetzner's cheaper CX plans were listed as unavailable when checked, and its prices rose
twice in 2026, so check the current price before ordering.

Sources:

- [Hetzner Cloud regular performance plans](https://www.hetzner.com/cloud/regular-performance)
  and [cost-optimized plans](https://www.hetzner.com/cloud/cost-optimized)
- [Backblaze B2 pricing](https://www.backblaze.com/cloud-storage/pricing)
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [Brevo free SMTP](https://www.brevo.com/free-smtp-server/)
- [healthchecks.io pricing](https://healthchecks.io/pricing)
- [Dynadot .co.ke pricing](https://www.dynadot.com/domain/co.ke)
