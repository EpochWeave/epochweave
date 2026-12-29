# 0052. One small service owns the tables; every other login is narrow

Date: 2026-12-29. Status: accepted (WP-36, asked for by the owner before real client data goes in), pending human review.

## Context

The API, the worker and the console signed in as the owner of the tables for work that spans workspaces, and because
applying metadata changes tables. That login reads every client's records. One mistake in any of the three, or one stolen
password, reached all of them (ADR 0033, 0034).

## Decisions

1. **A schema service** (`apps/schema`) is the only process with the owner's login. It runs migrations at start, makes and
   removes workspaces, and brings a workspace's record tables in line with its metadata. The other processes wait for it, then
   call it on the private network with a shared token.
2. **It takes no SQL.** A caller names a workspace and the tables it needs, by names and types that are checked. The service
   plans the statements itself, refuses to lose data without approval, and does not remove a workspace that is in use.
3. **Two system logins.** `ew_system` (API, worker) and `ew_console` (console) see past row-level security, but only on the
   platform's own tables their work needs, granted one by one in `login-rights.ts`. Neither can enter a workspace's schema,
   where records are, or change a table. Staff tables are the console's alone.
4. **A process refuses to start with too much.** In production it does not accept the owner's login, and one that uses the
   service checks that its own login cannot change tables.
5. **OpenFGA gets its own login**, which can reach only its own database.
6. **Development and tests keep one process.** With `DATABASE_OWNER_URL` and no `SCHEMA_URL` the same code runs in place. The
   tests of the platform use the narrow logins, so a missing right fails there first, and the browser tests run the service.

## Consequences

- A new table that system work needs must be granted in the migration that makes it.
- What a stolen system login still gives: account emails, workspace names and settings, metadata, events and workflow runs,
  which hold copies of some record values, and the rows about files. Not the records, and not the sealed secrets in clear.
- `ew_system` can mark a workspace for deletion, since owners do that through the API. The service would then remove it; the
  backups cover that.
- If the schema service is down, records keep working. Making a workspace and changing its structure say to try again.
- An existing server needs the new logins once, before the upgrade (docs/operations/hosting.md).
