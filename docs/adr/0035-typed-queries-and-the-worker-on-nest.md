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
  - `ownerTx(fn)` does the same on the owner pool.
  - `kyselyOn(client)` gives a query builder on a connection whose transaction is already open. It
    never begins, ends or releases anything, so typed and raw statements share the transaction.
  - `ownerDb` and `appDb` are for single statements outside a transaction.
- **The worker is a NestJS application context.** Each loop is a provider that starts when the
  application boots and stops on shutdown, as the API and console API already do.
- **No ORM.** Prisma, TypeORM and Drizzle expect a fixed schema, or hide the SQL that row-level
  security relies on.
- **New raw SQL is refused by lint.** Outside an allow-list (the record repository, migration lists
  and the schema code in `database.ts`), a string passed to `.query(...)` is a lint error.

## Patterns

- Rows are mapped to domain objects where they are read. Generated row types stay inside the
  infrastructure layer.
- Locks stay explicit: `.forUpdate()`, `.skipLocked()`.
- Writes that need the new row use `.returningAll()` or `.returning([...])`.
- Upserts use `.onConflict((oc) => oc.columns([...]).doUpdateSet(...))`.
- Values Kysely cannot express (`set_config`, row-level casts, `extract(epoch …)`) use the `sql`
  template tag. It is still parameterised.
- JSON columns take plain objects; Kysely sends them through `pg`, which serialises them.

## Consequences

- One generated file describes every fixed table. Changing a table means a migration, then
  `pnpm db:types`, then fixing whatever the compiler now flags.
- `withTenant(tenantId, client => …)` stays as the lower-level helper under `tx`. Code that only
  needs raw access (schema work) keeps using it.
- Kysely builds SQL strings only, so it adds no round trips. The load test confirms speed after the
  conversion.
