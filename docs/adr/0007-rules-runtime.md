# 0007. Rules runtime: our interpreter on the pinned ZEN expression engine

Date: 2026-12-20. Status: superseded by [0009](0009-logic-engine.md).

## Context

Rules must evaluate identically on the server (Node) and offline (browser/mobile). The published
ZEN WASM package lagged the native binding and gave different numbers (e.g. 49 vs 49.95).

## Decision

- The server uses the native `@gorules/zen-engine` 2.1.12 binding for expressions. For WASM we
  build our own `ew-zen-wasm` from the exact same `zen-expression` crate version (=2.1.8),
  wasm-bindgen 0.2.130. Numbers cross the boundary as exact decimal text (`float_roundtrip`,
  shortest representation, `Decimal::from_str_exact` on the way in; normalized decimal text on the
  way out), which gives bit-identical results.
- Graph evaluation (JSON Decision Model: input, output, decision table with `first`/`collect`,
  expression, switch nodes; `outputPath`, `passThrough`) is our TypeScript interpreter, so one
  implementation serves both backends and produces a trace for the UI.
- Effective dating (`isInForce`, `rulesInForce`, `versionInForce`) and plain-sentence rendering
  (`describeDecision`) live in the same library.

## Consequences

- Upgrading ZEN means bumping the npm binding and the crate pin together, then rerunning parity.
- Unsupported JDM node types (function nodes, decision references) are rejected at parse time.
