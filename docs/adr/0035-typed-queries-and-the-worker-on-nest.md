# 0035. Typed queries for fixed tables (Kysely), generated table types, and the worker on NestJS

Date: 2026-12-25. Status: accepted (owner's direction 2026-12-25, "implement this plan").
Plan: "Data access and worker clean-up plan".

## Decision

- **Fixed tables use Kysely.** The platform's own tables (users, sessions, staff, registry,
  workflows, events and the rest of the `ew` schema) are queried with Kysely, a typed query
  builder (MIT), on the existing `pg` pools. A misspelt table or column, or a wrong value type, fails
  at compile time.
- **Table types come from the migrations.** `pnpm db:types` migrates a scratch database with every
  platform migration and writes `libs/platform/tenancy/src/infrastructure/db-types.ts` with
  kysely-codegen, for the `ew` schema only. The file is generated, committed and never edited by
  hand. CI runs `pnpm db:types --verify` and fails when it drifts. Mappings: `date` stays
  `YYYY-MM-DD` text, `numeric` and `bigint` are text (exact money), and `timestamptz` is a `Date`.
- **Customer tables stay generated SQL.** Workspace schemas, their tables and every record query
  are built from metadata at runtime, with quoted names and parameters (`record-repository.ts`,
  schema code in `database.ts`). Compile-time types cannot describe tables that customers create.
- **Migrations stay SQL.** They hold policies, grants and triggers, and run under our own runner
  and advisory lock. Kysely's migrator is not used.
- **One connection, one transaction.**
  - `TenantDatabase.tx(tenantId, fn)` runs `fn(q, client)` in one transaction as the runtime role,
    with the workspace set for row-level security on every statement.
  - `ownerTx(fn)` does the same on the owner pool, and `appTx(fn)` on the runtime pool without a
    workspace (accounts, sessions and the registry are platform-wide).
  - `kyselyOn(client)` gives a query builder on a connection whose transaction is already open. It
    never begins, ends or releases anything, so typed and raw statements share the transaction.
  - `ownerDb` and `appDb` are for single statements outside a transaction.
- **The worker is a NestJS application context.** Each loop is a provider in `apps/worker/src/jobs`
  that starts on `onApplicationBootstrap` and stops on `beforeApplicationShutdown`, after the run in
  progress. The pools close in `onApplicationShutdown`, which Nest calls after every job has
  stopped, so no job loses its connection mid-run. The health endpoint is a provider too.
- **No ORM.** Prisma, TypeORM and Drizzle expect a fixed schema, or hide the SQL that row-level
  security relies on.
- **New raw SQL is refused by lint.** In `apps/*/src` and `libs/*/src`, a string passed to
  `.query(...)` is a lint error, except in `database.ts` and `test-database.ts` (transactions and
  schemas), `record-repository.ts` and `schema-sync.ts` (customer tables). Tests may use raw SQL to
  set up and inspect state.
- **Hooks and shared steps take the query builder.** Identity hooks, the permission queue, switch
  and notice changes, registry reviews and workflow starts take a `Query` bound to the caller's
  transaction, so their writes commit or roll back with it.

## Patterns

- Rows are mapped to domain objects where they are read. Generated row types stay inside the
  infrastructure layer.
- Locks stay explicit: `.forUpdate()`, `.skipLocked()`.
- Writes that need the new row use `.returningAll()` or `.returning([...])`.
- Upserts use `.onConflict((oc) => oc.columns([...]).doUpdateSet(...))`.
- Values Kysely cannot express (`set_config`, advisory locks, `extract(epoch …)`, `GREATEST`) use
  the `sql` template tag. It is still parameterised; `sql.raw` is used once, for `SET LOCAL
lock_timeout`, which takes no parameters, with a whole number computed in code.
- Read-only reports with many correlated subqueries (the console's client list, health counts,
  exchange-rate lookups) are written as one `sql` template with a typed result. They read better as
  SQL and still pass every value as a parameter.
- JSON columns take `jsonb(value)`, JSON text. Passing an array to `pg` directly would send a
  Postgres array literal, not a JSON array.
- Reading a JSON column gives `JsonValue`; it is cast to the domain type once, where the row is
  mapped, since the platform wrote that value itself.

## Consequences

- One generated file describes every fixed table. Changing a table means a migration, then
  `pnpm db:types`, then fixing whatever the compiler now flags.
- `withTenant(tenantId, client => …)` stays as the lower-level helper under `tx`. Code that only
  needs raw access (schema work) keeps using it.
- Kysely builds SQL strings only, so it adds no round trips. The load test after the conversion
  (2 cores, 10 virtual users, 60 s) ran 343 requests a second with no errors, against a baseline of
  246 before it; with 40 users it ran 391 a second.
- The identity service, about 900 lines, is now a facade over focused parts in
  `libs/platform/identity/src/infrastructure/identity/`: sessions, accounts, memberships, agents,
  password reset, two-factor and single sign-on. Its public methods did not change.
