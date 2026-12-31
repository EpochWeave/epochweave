# @ew/platform/authz

Access control on OpenFGA: roles as workspace data, record sharing, agents limited to their
person. Design: [ADR 0010](../../../docs/adr/0010-access-control.md).

## Pieces

- `domain/grants.ts`: capabilities, record actions (`all` / `own`), the role schema, starter roles.
- `domain/relationships.ts`: object ids (always carrying the workspace) and grants → tuples.
- `domain/fga-model.ts`: the OpenFGA model (DSL in the header comment).
- `infrastructure/openfga-store.ts`: `RelationshipStore` on OpenFGA; creates the store and model.
- `infrastructure/access-control.ts`: `AccessControl` (identity hooks, the outbox `flush`, roles)
  and `Access` (checks for one actor: `can`, `canCreate`, `canRecord`, `readScope`, `share`).
- `infrastructure/authz-migrations.ts`: `ew.roles`, `ew.authz_changes`, role foreign keys.

## The Client role

For the people a finished system is handed to. They read, make and change every record and delete their own, and see nothing that sets the
system up: no Builder, modules, connections, AI or workspace settings. New workspaces have it; add it to an older one in Settings > Roles.

## Tests

Integration tests need OpenFGA at `EW_TEST_OPENFGA_URL` (default `http://localhost:58080`, the
port of `pnpm infra:up`) and Postgres at `EW_TEST_ADMIN_URL`.
