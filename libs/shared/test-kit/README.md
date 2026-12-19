# @ew/shared/test-kit

Test helpers: Postgres test databases, tenants, fixtures, fake clock.

- **Owner:** platform team
- **Tags:** scope:shared, type:lib

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
