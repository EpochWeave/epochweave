# @ew/platform/change-pipeline

One pipeline for every change: change sets, static checks, schema plan, sandbox, scenario tests, preview, apply, rollback.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib, expose:composer

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
