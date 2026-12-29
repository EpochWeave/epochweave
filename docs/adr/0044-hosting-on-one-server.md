# 0044. Production runs on one server with Docker Compose and Caddy

Date: 2026-12-27. Status: accepted (WP-45, owner's brief: prefer one modest server over a complex
setup).

## Context

EpochWeave had no production packaging: `infra/compose.yml` runs local services only. The first
clients need a stack Vincent can run alone, cheaply, with backups he can trust.

## Decisions

1. **One server, Docker Compose** (`infra/production/compose.yml`): Postgres 17, OpenFGA, the API,
   the worker, the console API, a proxy and a backup job. No orchestrator.
2. **One Dockerfile, three images.** `server` (the three Node services, started with different
   commands), `proxy` (Caddy with both built web apps) and `backup` (pg_dump, rclone). The logic
   engine is compiled to WebAssembly in the build, as in CI.
3. **Caddy for HTTPS.** It gets and renews certificates by itself, serves the web apps, forwards
   `/v1` on each name to its API, and adds the security headers, including a content security policy
   checked against the built app.
4. **Modules as built JavaScript.** Production cannot import TypeScript, so the image builds each
   module to `src/module.mjs` and drops the source; the on-disk registry loads the built file only
   when the source is absent, so a stale build never hides an edit in development. Test modules
   (`fixture-*`) are left out of the images.
5. **Three database logins.** `postgres` (superuser) only for backups and restores, because workspace
   tables force row-level security even for their owner; `ew_owner` owns the schema, runs migrations
   at start-up under a lock and does the work that spans workspaces; `ew_app` at run time, under
   row-level security. `ew_owner` is not a superuser but has `BYPASSRLS`, so it can read and change
   every workspace. `ew_app` never has it.
   _Corrected on 2026-12-28:_ at first `ew_owner` had no `BYPASSRLS`, checked only by migrating a fresh
   database. Row-level security then hid every workspace's rows from it without an error: nobody could
   join by invitation, and events, schedules, files and recalculations stood still. The API, the worker
   and the console API now refuse to start with such a login.
   _Changed on 2026-12-29:_ `ew_owner` belongs to the schema service alone, and the others have narrow logins (ADR 0052).
6. **Nightly logical backups** with a checksum, kept 60 days, copied off site with rclone, reported
   to a healthchecks-style URL (start, success, failure, disk over 85 %). Continuous WAL archiving is
   left for when a client needs minutes rather than a day of recovery point.
7. **Restores rebuild permissions.** OpenFGA's own database is not backed up. `ew.authz_changes` keeps
   every change ever made to permissions, so a restore starts OpenFGA empty and replays that log.
   Backing up both databases would let them disagree, since two dumps are never of the same moment.
8. **CI uses the images.** `smoke.sh` builds them, starts the stack and works through it as people
   would, with secrets made during the run: on `main`, and on pull requests that touch
   `infra/production`, `tools/ops` or the lockfile.
9. **Alerts without a monitoring stack:** an external uptime check on the health URLs and the
   backup check. Metrics stay available for Prometheus later.

## Consequences

- Losing the server loses at most the time since the last nightly backup, once off-site copies are
  on, and about an hour to rebuild.
- Images are built on the server at first (10 to 20 minutes); building them in CI and pulling them
  is the next step when releases are frequent.
- Nothing may delete rows from `ew.authz_changes` for a workspace that still exists.
- The backup scripts' notes were wrong: they said to run as the owner login, which works only when
  the owner is a superuser (as in CI). They now say superuser.
