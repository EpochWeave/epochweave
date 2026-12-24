# @ew/platform/data

Storage generated from metadata, and the record repository.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib

- `desiredTables` maps resolved objects and fields to tables and columns (money stores its
  currency in a companion column; relations become foreign keys; unique fields get partial
  unique indexes).
- `planDdl` (pure) compares that with the catalog: additive steps run automatically, drops are
  destructive and need approval, type changes are blocked because they need a data migration.
  `syncSchema` applies a plan as the owner role in one transaction. Every new table gets forced
  row-level security and grants for the runtime role.
- `RecordRepository`: create, get, update, soft delete, list (filters, sort, pages) and history.
  Values use the logic engine's JSON conventions (exact decimal strings, money with currency,
  ISO dates). Every write checks the version the caller read, and writes the audit trail and an
  outbox event in the same transaction, all inside `withTenant`.
