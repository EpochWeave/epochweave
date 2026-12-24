# @ew/runtime/module-host

Module host: registry sources, install planner (dependencies, layer order), tier enforcement, and the runtime context modules receive.

- **Owner:** platform team
- **Tags:** scope:runtime, type:lib

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
