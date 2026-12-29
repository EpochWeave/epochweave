# Hosting EpochWeave on one server

How to run EpochWeave for clients on one modest Linux server with Docker (WP-45). Everything runs
from `infra/production/`. The costs and the go-live checklist are in [go-live.md](go-live.md); the
day-to-day runbook (metrics, incidents, rotating keys) is [runbook.md](runbook.md).

## What runs

| Container   | What it is                                                                          |
| ----------- | ----------------------------------------------------------------------------------- |
| `proxy`     | Caddy: HTTPS certificates, the web app and the console, `/v1` to the APIs           |
| `api`       | The customer API. Runs database migrations when it starts                           |
| `worker`    | Events, workflows, schedules and exchange rates                                     |
| `admin-api` | The operator console's API                                                          |
| `postgres`  | PostgreSQL 17, all data                                                             |
| `openfga`   | Permission checks, stored in Postgres                                               |
| `backup`    | A checked database backup every night, kept 60 days, copied off site with the files |

Files and photos of records are not on the server: they are in a private bucket at a storage
provider (see [Files](#files)). The API, worker and console API share one image. Only the proxy is reachable from outside (ports
80 and 443). The console API also refuses addresses outside `CONSOLE_ALLOWED_IPS` when it is set.

## First install

1. **A server**: Ubuntu 24.04 with at least 2 vCPUs, 4 GB of memory and 40 GB of disk (see
   [go-live.md](go-live.md)). Allow only SSH, 80 and 443 in its firewall.
2. **DNS**: two A records pointing at the server, such as `app.example.co.ke` (clients) and
   `console.example.co.ke` (you).
3. **Docker**: install Docker Engine with the Compose plugin
   ([docs.docker.com/engine/install/ubuntu](https://docs.docker.com/engine/install/ubuntu/)).
4. **The code**: `git clone` the repository to `/opt/epochweave` and check out the release to run.
5. **The bucket for files**: make it as described under [Files](#files), and keep its keys for the
   next step.
6. **Settings**: `cp infra/production/.env.example infra/production/.env`, fill in every value (the
   file explains each one), then `chmod 600 infra/production/.env`. Keep a copy of the file in your
   password manager: without `SECRETS_KEYS` saved connection secrets cannot be read.
7. **Start**, from `/opt/epochweave`:

   ```sh
   docker compose -f infra/production/compose.yml up -d --build --wait
   ```

   The first build compiles the engine and both web apps and takes 10 to 20 minutes on a small
   server. `--wait` returns once every health check passes. Caddy then gets the certificates
   (ports 80 and 443 must be open).

8. **Your console login**, once:

   ```sh
   docker compose -f infra/production/compose.yml exec admin-api \
     node dist/apps/admin-api/create-owner.mjs --email=you@example.co.ke --name="Your Name"
   ```

   It prints a one-time link (24 hours) to set your password and authenticator.

9. **Your own account** on the app: create your workspace at `https://app.example.co.ke/sign-up`.
10. **Turn public sign-up off** in the console: Platform > Switches > Sign-up. You keep making
    workspaces from your workspace menu; clients join by invitation
    ([client-delivery.md](client-delivery.md)).
11. **Try a photo** from your phone: add an object with a photo field, take a picture, and open it. This
    proves the bucket's keys and its rule for browsers.
12. **Alerts**: set them up as below, then follow the go-live checklist.

All later commands are run from `/opt/epochweave`. To shorten them:

```sh
alias ew='docker compose -f /opt/epochweave/infra/production/compose.yml'
```

## Upgrading

```sh
git fetch && git checkout <release>
ew exec backup /opt/ew/backup-loop.sh once     # a backup first, every time
ew up -d --build --wait
```

The schema service applies new migrations when it starts, and the other services wait for it. If a release goes wrong, restore the backup you just took (below) and check out
the previous release.

## Secrets

- All of them live in `infra/production/.env` on the server (root only, `chmod 600`), and in your
  password manager. Nothing secret is in the repository or the images.
- Database logins are listed below. Guard `ew_owner`'s password like the superuser's: it can read every
  workspace. Only the schema service has it.
- Rotating `SECRETS_KEYS`: put the new key first and keep the old one after it, restart, then
  re-save connections and two-factor setups. See [runbook.md](runbook.md).

## Database logins

| Login        | Who has it          | What it can do                                                                              |
| ------------ | ------------------- | ------------------------------------------------------------------------------------------- |
| `postgres`   | backup, restore     | Superuser                                                                                   |
| `ew_owner`   | the schema service  | Owns the tables: migrations, making and changing the tables of workspaces                   |
| `ew_system`  | the API, the worker | The platform's own tables, for work that spans workspaces. No records, no changes to tables |
| `ew_console` | the console         | The same, with the staff's tables                                                           |
| `ew_app`     | all three           | Everything done for a person or a workspace, under row-level security                       |
| `ew_openfga` | OpenFGA             | Its own database                                                                            |

They are made the first time the database starts. **On a server that ran before the schema service existed**, once: add
`EW_SYSTEM_PASSWORD`, `EW_CONSOLE_PASSWORD`, `EW_OPENFGA_PASSWORD` and `SCHEMA_TOKEN` to `.env`, take a backup, check out the
release, then:

```sh
ew stop api worker admin-api openfga
ew up -d --wait postgres
ew exec postgres bash /docker-entrypoint-initdb.d/10-roles.sh   # makes what is missing, keeps the rest
ew up -d --build --wait
```

## Files

Browsers send files straight to the bucket and open them from it, with links the API signs for a few
minutes. Any S3-compatible storage with signed links and CORS should do; the smoke test uses
SeaweedFS. With Cloudflare R2:

1. Make a bucket, such as `epochweave-files`. Leave public access **off**.
2. Make an API token with **Object Read & Write** for that bucket only. It gives the two keys, and the
   endpoint `https://<account id>.r2.cloudflarestorage.com`.
3. In the bucket's settings, add this CORS rule with your own address, so that only your app's pages
   may send to it, and hand its pictures to the interfaces they show:

   ```json
   [
     {
       "AllowedOrigins": ["https://app.example.co.ke"],
       "AllowedMethods": ["PUT", "GET"],
       "AllowedHeaders": ["content-type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

4. Fill in the `FILES_` settings. Do not add a rule that deletes old objects.

What people delete is deleted from the bucket within seconds, uploads nobody saved after a day, and
all files of a workspace when it is deleted. Uploads fail when the bucket is unreachable; everything
else keeps working.

## Email

Password resets, console invitations and approval notices are sent through `SMTP_URL`. Any SMTP
provider works; a free plan is enough at first (see [go-live.md](go-live.md)). Send from an address
on your own domain and add the provider's SPF and DKIM records to its DNS, or mail lands in spam.
Check it by asking for a password reset for your own account.

## Health and logs

- `https://app.example.co.ke/health/ready` and `https://console.example.co.ke/health` answer 200
  when the services are up. Docker restarts a container whose health check fails.
- `ew ps` shows each container's health. `ew logs -f api` (or `worker`, `admin-api`, `proxy`)
  follows its logs: one JSON line per event, with passwords, tokens and cookies removed. Docker keeps
  five files of 10 MB per container.

## Alerts

Three alerts cover the first clients; all have free plans (see [go-live.md](go-live.md)):

1. **Down**: an uptime monitor that checks `https://app.example.co.ke/health/ready` and
   `https://console.example.co.ke/health` every few minutes and emails you when either fails. With
   `CONSOLE_ALLOWED_IPS` set, the console answers only those addresses: check only the app, or add
   the monitor's addresses.
2. **Backups**: make a check on healthchecks.io with a one-day period and an hour's grace, and put
   its ping URL in `BACKUP_PING_URL`. You hear about it if a backup fails, the off-site copy fails,
   the disk is over 85 % full, or no backup runs at all.
3. **Certificates**: Caddy renews them by itself; the uptime monitor fails if one ever lapses.

For more, scrape `/metrics` with `METRICS_TOKEN` and set the alerts listed in the runbook.

## Backups

The `backup` container takes a full, checksummed backup every night at `BACKUP_AT` (02:30
Nairobi time by default) into `infra/production/backups/` on the server, deletes copies older than
60 days, and copies new ones to `BACKUP_REMOTE` when it is set. Set it: a backup on the same server
is lost with the server. Any S3-compatible storage works; fill in the `RCLONE_*` settings. Use
another provider than the one with the files, so one lost account never takes both.

The same run mirrors the files to `BACKUP_REMOTE/files`. A file deleted since the last run moves to
`files-deleted/<time of the run>` there and is kept for 60 days too, so every backup you still have can
get its files back. Without `BACKUP_REMOTE` the files have no backup, and the log says so. The keys need
to list, write and delete there. Do not set a rule at the provider that deletes old objects: the newest
copy of a file can be years old.

- Run one now: `ew exec backup /opt/ew/backup-loop.sh once`.
- See them: `ls -l infra/production/backups/`.

## Restoring

```sh
infra/production/restore.sh ew-YYYY-MM-DD-HHMM.dump
```

The name is a file in `infra/production/backups/`, with its `.sha256` file beside it. The script:

1. Checks the file and restores it into a new database, all or nothing, as the database superuser
   (workspace tables enforce row-level security even for their owner).
2. Brings back the files that database names and storage no longer has, from the off-site copy. Files
   added since are left alone.
3. Stops the services, keeps the current database under another name, and switches to the restored
   one.
4. Starts an empty permission store and waits until the worker has rebuilt it. Permissions are not in
   the backup; the database holds the full list of changes to them, and the restore queues it again.
5. Starts everything and waits for the health checks.

Then sign in and open a workspace you know. When you are sure, drop the kept database (the script
prints its name): `ew exec postgres psql -U postgres -c 'DROP DATABASE <name>'`.

On a new server, install as above with the same `.env`, copy the backup and its `.sha256` file from
off site into `infra/production/backups/`, and run the script before anyone uses the server.

CI tests this with the production images (`infra/production/smoke.sh`), on `main` and on pull requests
that touch them, including a file that was deleted since the backup, along with HTTPS, headers, sign-up,
invitations and the console owner.
