# @ew/platform/layering

Layer resolution: platform, modules, tenant. Property ownership and element-wise merge of views and forms.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
