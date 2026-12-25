# 0033. Operations: metrics without a client library, a restore drill in CI, a repeatable load test

Date: 2026-12-25. Status: accepted (owner's direction 2026-12-25, "proceed" with WP-31).

## Decision

- **Metrics.** The API and the worker expose Prometheus metrics at `/metrics`, behind a bearer
  secret (`METRICS_TOKEN`). Without the secret set, the endpoint does not exist.
  - Metrics come from `@ew/runtime/observability`, about 120 lines with no client library (one
    less dependency to vet).
  - Requests are labelled by route template, never by raw path.
  - The worker serves `/health/live`, `/health/ready` and `/metrics` on `HEALTH_PORT`. It is ready
    while its event relay keeps finishing rounds.
- **Access logs.** The API writes one structured line per request (request id, method, route,
  status, time). Bodies, headers and queries never go in it.
- **Tracing.** No distributed tracing yet: OpenTelemetry would add a large dependency tree, and
  request ids already tie log lines together. Revisit once there is more than one service hop.
- **Backups.** Point-in-time recovery at the database is the primary backup. On top of that,
  `tools/ops/backup.sh` and `restore.sh` take and restore checksummed logical dumps, with the
  restore all or nothing. CI runs a restore drill on every change, checking:
  - row counts and migrations;
  - the staff log chain;
  - the append-only triggers;
  - row-level security and the runtime login.
- **Load.** `pnpm load` signs up workspaces, seeds them and runs a read-heavy command mix,
  reporting percentiles. Baselines and launch thresholds live in `docs/operations/`.
- **Database logins stay as they are for now.** The worker needs the owner login, because workflow
  steps can apply metadata changes, which are DDL. A relay-only role would narrow nothing while the
  owner credentials sit in the same process. The narrowing that helps is moving DDL into one small
  service, planned with WP-35 part B's console login.

## Consequences

- Prometheus needs the token configured. The metrics carry no customer data, but they do show
  traffic shapes, hence the secret.
- CI installs the PostgreSQL 17 client tools so pg_dump matches the server.
- Load numbers on a 2-core development machine are floors. The launch criteria require a run on
  production hardware.
