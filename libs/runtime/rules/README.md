# @ew/runtime/rules

ZEN decision models bound to metadata types: validation at save and plain-sentence rendering.

- **Owner:** platform team
- **Tags:** scope:runtime, type:lib

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
