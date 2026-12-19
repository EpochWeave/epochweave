# @ew/runtime/flows

Status flows: XState statecharts stored as JSON, guards from ZEN, permission-checked transitions.

- **Owner:** platform team
- **Tags:** scope:runtime, type:lib

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
