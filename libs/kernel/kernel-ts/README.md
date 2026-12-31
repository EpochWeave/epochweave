# @ew/kernel

The calculation engine, for TypeScript. The engine itself is written in Rust (`../kernel-rs`) and runs as one WebAssembly file, so that a
total is the same on the server and in the browser.

It evaluates **calculation models**: inputs, formulas, tables, rates with dates, checks and examples, all stored as data. Numbers are
exact decimals, every result can be explained step by step, and a model that runs too long is stopped.

- `createNodeEngine()` gives the engine to server code.
- The engine knows **no business rule**: no tax, no price, no country. `pnpm check:kernel-purity` fails if one gets in. Such rules belong
  in models.
- Build it with `pnpm kernel:build` after a change in Rust.

Decision: [ADR 0009](../../../docs/adr/0009-logic-engine.md).
