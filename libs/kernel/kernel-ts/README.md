# @ew/kernel

Typed bindings to the Rust calculation kernel (tax, pricing, discounts, stock costing), native addon and WASM.

- **Owner:** platform team
- **Tags:** scope:kernel, type:lib

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
