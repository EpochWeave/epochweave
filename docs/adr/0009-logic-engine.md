# 0009. Logic engine: business methods are data, the engine only runs them

Status: Accepted; approved by the owner on 2026-12-20. Date: 2026-12-20.
Supersedes [0005](0005-rust-kernel-build.md), [0006](0006-kernel-primitives-logic-as-data.md) and
[0007](0007-rules-runtime.md).

## Context

ADR 0006 moved rates and bands out of code but kept the _methods_ in code: tax inclusive or
exclusive, compound components, document rounding, price-list priority, FIFO and average costing
in the Rust kernel, and the whole payslip order in the payroll module's TypeScript. Every method a
business could want differently still needed a code change. Decisions were written in ZEN decision
models while arithmetic lived in kernel operations: two systems, two languages, no single
explanation. Product modules (payroll, a Kenyan rule pack) were being built in this repository,
although modules belong in the marketplace.

## Decision

1. **The engine holds no business logic.** `libs/kernel` is a logic engine: exact numbers, a typed
   formula language, calculation models, decision tables, dated parameters, checks, examples,
   explanations (trace) and limits. Its source may not name any business concept
   (`pnpm check:kernel-purity` fails on words such as tax, price, payroll, stock).
2. **Every method is a calculation model (data).** A model is a list of elements: inputs, values
   (formulas, optionally once per item of a list, with ordered exceptions), dated parameters,
   decision tables (first or collect), functions, checks and examples. Modules ship models; other
   modules and tenants patch individual elements through the existing layering engine (element
   merge by `id`); the AI edits them through the same change pipeline.
3. **One language everywhere.** Spreadsheet-style operators and upper-case functions; exact
   fractions until an explicit `ROUND(value, increment, mode)`; money carries its currency and
   currencies never mix; JSON floats are refused at the boundary. Only domain-free building blocks
   are built in: `ALLOCATE` (exact splits), `BANDS`/`SPLITBANDS`, `CONSUME` (take from ordered
   lots), `CLAMP`, `PRORATE`, list functions with lambdas, `REDUCE`, dates. No loops, recursion or
   I/O, so every model finishes; a step budget stops runaway ones.
4. **One build.** The engine is Rust compiled to WebAssembly only; servers run the same file as
   browsers and devices. The native addon and the ZEN runtime are removed, so there is no parity
   to test. A command-line build of the same core exists for development machines that cannot
   install the wasm32 target (`EW_ENGINE_DEV_CLI`); CI and production never use it.
5. **Modules are not built here.** Product modules are marketplace packages. This repository holds
   only test-fixture modules (`modules/fixture-*`) that prove the install path end to end.

## Proof

The removed kernel operations (document components inclusive and exclusive, components on earlier
components, line and document rounding, price selection, FIFO and moving-average costing, bands,
caps, proration) are reproduced as data in `libs/kernel/kernel-rs/conformance/*.json`, with the
same numbers, and run on every build together with diagnostics, limits, trace and property tests.
`modules/fixture-calc-extension` tests install -> layer -> tenant patch -> evaluate.

## Consequences

- Money changes are model changes: reviewed through the change pipeline with the model's examples
  as tests. Statutory models still need human approval before merge (AGENTS.md "Never").
- The language is ours to maintain: parser, type checker, interpreter, documentation. It stays
  small on purpose. Its semantics are pinned by the conformance suite.
- Records not yet built (WP-07) will call models through the same engine; validation and routing
  models use `purpose: validation | routing`.
- Numbers are exact at any size (big integers), with a size limit of about 1,200 digits per
  number so a runaway model cannot exhaust memory (LIMIT error). Owner approved 2026-12-20.
- Open: units on quantities; an editor with type hints; a sandboxed WebAssembly escape hatch at extension points.
