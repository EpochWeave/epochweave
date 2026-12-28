# @ew/runtime/registry

The registries of what a workspace can install: marketplace modules (ADR 0030) and connectors (ADR 0039), with their review, signing and OAuth apps.

- **Owner:** platform team
- **Tags:** scope:runtime, type:lib

## Layout

- `src/infrastructure`: the services and their tables
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
