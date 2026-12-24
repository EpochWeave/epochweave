# @ew/kernel

Typed bindings to the logic engine: it evaluates calculation models (data written by modules, tenants and the AI) exactly, explains every value and stops runaway models. One WebAssembly build runs on servers, browsers and devices. The engine holds no business logic.

- **Owner:** platform team
- **Tags:** scope:kernel, type:lib

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
