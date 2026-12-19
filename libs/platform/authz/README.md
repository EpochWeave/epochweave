# @ew/platform/authz

Permissions on OpenFGA: tenant roles, record sharing, agent scopes.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
