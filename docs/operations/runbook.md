# Operations runbook

How to run EpochWeave in production. Decisions: ADR 0032 (hardening) and ADR 0033 (operations).
Installing on one server: [hosting.md](hosting.md); before real client data: [go-live.md](go-live.md).

## Processes

| Process                  | Serves                               | Health                                         | Scale                               |
| ------------------------ | ------------------------------------ | ---------------------------------------------- | ----------------------------------- |
| `apps/api`               | Customer API and the web app's `/v1` | `GET /health/live`, `GET /health/ready`        | Horizontally, behind a proxy        |
| `apps/worker`            | Events, workflows, schedules, rates  | `HEALTH_PORT`: `/health/live`, `/health/ready` | 1 or more (relay is SKIP LOCKED)    |
| `apps/admin-api`         | The staff console's API              | `GET /health`                                  | 1, behind `ADMIN_ALLOWED_IPS`       |
| `apps/web`, `apps/admin` | Static files                         | –                                              | CDN or the proxy                    |
| PostgreSQL 17            | Everything                           | –                                              | One primary, a replica for failover |
| OpenFGA                  | Permission checks                    | `/healthz`                                     | 2 or more, Postgres-backed          |

Serve the web app from the API's origin: the proxy sends `/v1/*` to the API and everything else to
the static files. The session cookie is same-site strict and HTTP-only, so another origin will not
work without a deliberate CORS decision.

The worker is ready only while its event relay keeps finishing rounds. If readiness drops, events
stop reaching handlers. Workflows then don't start, and the outbox backlog metric grows.

On SIGTERM the worker lets each job finish the run in progress, then closes its database pools.
Give the container at least 30 seconds to stop before it is killed. A job cut off mid-run is safe
(runs are leased and events are delivered at least once), but it waits for its lease to expire.

## Settings that production requires

Both the API and the worker refuse to start in production without these:

- `NODE_ENV=production`.
- `SECRETS_KEYS`: keys that seal connection secrets and two-factor keys. Keep the old keys listed
  after rotating, because the first key seals and every listed key opens.
- `SMTP_URL` (API): password reset mail.
- `WEB_URL=https://…` and `COOKIE_SECURE=true` (API).
- `RATE_LIMIT_STORE=postgres` (API): limits are shared across instances.
- Database URLs with passwords. Turn TLS on at the database (`sslmode=require` in the URL).
- `ALLOW_PRIVATE_NETWORKS` unset.

Recommended:

- `METRICS_TOKEN`: at least 24 random characters, on both the API and the worker. Prometheus sends
  it as a bearer token.
- `HEALTH_PORT` on the worker.
- `REGISTRY_PUBLIC_KEY` on the API and the worker. The signing key lives only on `apps/admin-api`.
- On `apps/admin-api`: `SMTP_URL` (required in production) and `CUSTOMER_WEB_URL` (https), so
  staff can send customers reset links and owners get ownership notices.

## Switches and notices

Staff turn sign-up, the AI composer (also for one workspace) or module publishing off from the
console's Platform page, with a fresh code. Every API instance follows within ten seconds. Notices
for customers are published from the same page. Use them for planned maintenance before you start.

## Workspace deletion

The worker deletes workspaces whose 30-day wait has ended. It checks hourly (`PURGE_EVERY_MS`) and
handles at most 20 per run. Restoring a deleted workspace means restoring a backup into a separate
database and exporting from there, so keep backups for at least the wait plus 30 days.

## Database logins

Who has which login, and what each may do: [hosting.md](hosting.md#database-logins). Why: ADR 0052.

- The API, the worker and the console refuse to start with a system login (`DATABASE_SYSTEM_URL`) that lacks `BYPASSRLS`, since
  work that spans workspaces would find nothing and say nothing, and with one that may change tables.
- **"permission denied for table"** in a log of the worker or console means a new piece of work reads a table its login was not
  granted. Grant it in the migration that made the table, not by hand.
- **"Changes to the structure of workspaces are not available for a moment"** means the schema service is down:
  `docker compose logs schema`. Records keep working meanwhile.

Built-in time limits:

- Runtime statements stop after 60 s, and an idle open transaction is ended after 60 s.
- Connecting gives up after 10 s.
- The schema service has no statement limit; it and the system logins end idle transactions after 5 minutes.

## Metrics

`GET /metrics` on the API and the worker's health port, with `Authorization: Bearer $METRICS_TOKEN`:

| Metric                                                | Where  | Watch for                                                    |
| ----------------------------------------------------- | ------ | ------------------------------------------------------------ |
| `ew_http_requests_total{route,status}`                | API    | Rising 5xx; 429 spikes (limits being hit)                    |
| `ew_http_request_duration_seconds`                    | API    | p95 above the launch criteria below                          |
| `ew_db_connections`, `_idle`, `ew_db_clients_waiting` | both   | Waiting clients mean the pool is too small                   |
| `ew_outbox_backlog`, `ew_outbox_oldest_seconds`       | worker | Oldest event older than a minute                             |
| `ew_relay_events_total{outcome}`                      | worker | `failed` rising: handler errors (dead letters after 8 tries) |
| `ew_worker_task_errors_total{task}`                   | worker | Any steady increase                                          |
| `ew_worker_task_last_ok_seconds{task}`                | worker | A task that stopped finishing                                |

Routes are labelled by their template (`/v1/workspaces/:workspaceId/commands/:name`), never the
raw path, so no ids reach the metrics.

Suggested alerts:

- API 5xx above 1 % for 5 minutes.
- API p95 above 500 ms for 10 minutes.
- Outbox oldest event over 120 s.
- Worker not ready for 2 minutes.
- Waiting database clients above 0 for 5 minutes.

## Logs

The services write JSON lines to stdout (pino). The API writes one `request` line per answer, with
`reqId`, method, route template, status and milliseconds; turn it off with `ACCESS_LOG=off`.
Request ids come from the proxy's `X-Request-Id` when it looks like an id, otherwise a new UUID,
and are returned in the response header. Authorization and cookie headers, passwords, tokens,
secrets, challenges and confirm codes are redacted.

## Backups

1. **Continuous**: run the database with WAL archiving and point-in-time recovery (a managed
   Postgres, or pgBackRest/WAL-G). Target: lose at most 5 minutes of data (RPO 5 min).
2. **Logical, daily**: run `tools/ops/backup.sh "$SUPERUSER_URL" ew-$(date +%F).dump` as the
   database superuser (workspace tables force row-level security, which hides rows from
   any login it applies to). It writes a custom-format dump and a `.sha256` file. Copy both off site, encrypted.
   Keep 60 days (the 30-day deletion wait plus 30), so a deleted workspace can still be recovered on
   request. On the one-server setup the `backup` container does this every night
   ([hosting.md](hosting.md)).
3. **Before every upgrade**, take a logical backup.
4. **Files** are in object storage, not in the dump. With `FILES_REMOTE` and `BACKUP_REMOTE` set,
   `tools/ops/backup-loop.sh` mirrors them and keeps deleted ones as long as the dumps.

Use a `pg_dump` at least as new as the server. The dump includes every workspace schema, grants,
row-level security policies and triggers, including the append-only record history and staff log.

## Restore

1. Create the roles in the new cluster first, with new passwords: run `infra/production/postgres/init-roles.sh`.
2. Create an empty database owned by `ew_owner`, then `GRANT CONNECT ON DATABASE … TO ew_app, ew_system, ew_console`.
3. Run `tools/ops/restore.sh ew-YYYY-MM-DD.dump "$NEW_SUPERUSER_URL"`, connected to the new
   database as the superuser. It checks the checksum and restores in one transaction: all or
   nothing.
4. Run `tools/ops/restore-files.sh ew-YYYY-MM-DD-HHMM.dump "$NEW_SUPERUSER_URL"` to bring back files
   deleted since. It lists what neither storage nor the off-site copy has, and can be run again.
5. Give OpenFGA an empty database, point the services at the new databases, and start the worker
   first. Permissions are not in the backup: the restore queues every permission change again and
   the worker applies them. Start the rest when `ew.authz_changes` has no row with `applied_at` null.
   Migrations already applied are skipped. On the one-server setup, `infra/production/restore.sh`
   does all of this.
6. Check:
   - `/health/ready` on the API and the worker.
   - The staff console's log page shows "Intact".
   - A known workspace opens, and a photo in it.

Target: service back within 1 hour (RTO 1 h).

**Restore drill.** CI runs `libs/runtime/server/tests/integration/backup-restore.test.ts` on every
change. The test backs up a database, restores it into an empty one, then checks:

- every table's row count and the migrations;
- the staff log's hash chain;
- that the history still refuses edits;
- that row-level security is still on, and that the runtime login still works.

Also run a drill against a copy of production every quarter, and time it.

## Load

Run `pnpm load -- --base <url> --workspaces 4 --users 40 --seconds 60 --out report.json` against a
disposable stack with the rate limits raised. The mix is 50 % list, 25 % get, 10 % count, 10 %
create and 5 % update.

Baseline, 2026-12-25. One API process run from source, with Postgres 16 and an in-memory OpenFGA,
all on one 2-core machine (so these are floors, not capacity). Latencies are in milliseconds.

| Users | Requests/s | List p50 / p95 / p99 | Create p50 / p95 / p99 | Errors                       |
| ----- | ---------- | -------------------- | ---------------------- | ---------------------------- |
| 10    | 246        | 35 / 59 / 72         | 59 / 88 / 104          | none                         |
| 40    | 236        | 143 / 213 / 251      | 276 / 374 / 444        | 4 expected version conflicts |

Throughput stays flat from 10 to 40 users because the machine's CPU is saturated: latency grows
while requests per second stay the same. Reports are in `docs/operations/load-baseline-*.json`.
Repeat on production-sized hardware before launch (see launch criteria).

## Incidents

- **A workspace misbehaves**: suspend it from the staff console (needs a fresh code). Commands answer
  423 and its workflows wait. Nothing is deleted.
- **A module version is bad**: pull it in the console. Installs stop, and installed copies keep the
  version they have until the owner upgrades.
- **A leaked metrics token**: rotate `METRICS_TOKEN`. Metrics carry no customer data.
- **A leaked secrets key**: add a new key first in `SECRETS_KEYS`, then re-save each connection and
  two-factor setup. Remove the old key afterwards.
