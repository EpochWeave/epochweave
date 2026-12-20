# Progress

Last updated: 2026-12-20. Branch: `build/walking-skeleton`.
Status of every package, with notes: [work-packages.json](work-packages.json).

## Latest session (2026-12-20): the logic engine

Owner direction: build the blocks that any business system is made from; no business method in
code; no product modules in this repository (they are marketplace packages). ADR 0009 records it
and supersedes ADRs 0005, 0006 and 0007.

1. **Logic engine** (`libs/kernel`, WP-12). The old kernel's tax, pricing, costing and primitive
   operations are deleted. The engine now evaluates calculation models: a typed formula language
   with exact fractions, explicit rounding (7 modes), money with currency, decision tables (first,
   collect, unary tests), dated parameters, functions, exceptions ("unless"), checks, examples,
   a trace of every value, a step budget and batch evaluation. Only domain-free built-ins
   (ALLOCATE, BANDS, SPLITBANDS, CONSUME, CLAMP, PRORATE, list functions, REDUCE, dates).
   One WebAssembly build; the native addon is gone.
2. **Proof.** `libs/kernel/kernel-rs/conformance/` reproduces every removed kernel operation as data
   with the same numbers (document components inclusive and exclusive, components on earlier ones,
   line and document rounding, price selection, FIFO and moving-average costing, bands, caps,
   proration), plus language features and 18 rejected-model diagnostics. Property tests (2,000 cases
   each) for exact arithmetic, rounding and allocation. Clippy clean.
3. **Platform.** Component type `rule` (ZEN) replaced by `model`. Model elements merge layer by
   layer by id, so an extension pack or tenant changes one value, adds an input or a dated
   parameter version, or removes an element, without restating the model. `ctx.models` gives
   modules the effective model in force. The ZEN runtime and `@gorules/zen-engine` are removed.
4. **No product modules.** `payroll`, `payroll-ke` and `@ew/contracts/payroll` are removed. Two test
   fixtures (`modules/fixture-calc`, `modules/fixture-calc-extension`) prove install -> layer ->
   tenant patch -> evaluate, including dated parameters, exceptions, removal, broken-model
   diagnostics and model checks.
5. **Gates.** The purity check now fails if engine source names any business concept (tax, price,
   payroll, stock, discount, invoice, ...). AGENTS.md, docs/architecture.md and work-packages.json
   updated; product-module packages (WP-17 to WP-22, WP-29) are marked `marketplace`.

Local note: the wasm32 Rust target cannot be downloaded in this environment, so local runs used
the development host of the same core (`EW_ENGINE_DEV_CLI`). CI builds and tests the WebAssembly
file. Confirm the CI run is green.

## Done

| Area                                   | What works                                                                                              | Proof                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| WP-01 scaffold                         | Monorepo, strict TS 6, boundary tags, generators, licence gate, CI, boundary and provenance checks      | `pnpm gates`, `pnpm check`                                                     |
| WP-02 infra                            | Postgres 17, Valkey, OpenFGA, Restate, ClickHouse, PowerSync                                            | `pnpm infra:up`                                                                |
| WP-05 layering (partial)               | Layer resolution, ownership, element merge, three-way upgrade merge                                     | `platform-layering`                                                            |
| WP-11 models in the platform (partial) | `model` components, element-level layering, models in force per date, `ctx.models`                      | `runtime-module-host`, `module-fixture-calc-extension`                         |
| WP-12 logic engine                     | Typed formula language, calculation models, exact numbers, trace, limits, WebAssembly                   | `kernel-rs` (conformance, properties), `kernel-ts`, `pnpm check:kernel-purity` |
| WP-16 module system (partial)          | Manifests, semver install planner, install-time validation, tier rules, dev registry, `@ew/sdk/testing` | `runtime-module-host`, `sdk`                                                   |

## Pending human review

- **Needs human approval (money):** the logic engine (ADR 0009). It replaces the kernel tax
  changes of commit 1c84b6a; those results are kept as conformance cases.
- ADRs 0001 to 0004, 0008 and 0009.
- Provenance allowlist entry for `libs/shared/utils/src/domain/ids.ts`.
- WP-03 stays deferred until a lawyer reviews the clean-room process.

## Next (in order, once reviewed)

1. WP-06 change pipeline: every model change runs `model.check` and the model's examples before a
   new version is accepted.
2. WP-04 identity, WP-07 tenancy and data layer (RLS isolation tests); validation models on save.
3. WP-10 events, WP-08 commands and API generation, WP-09 authorization.
4. Model editor support in the UI: formula bar with diagnostics (spans exist), table editor, trace view.
5. WP-15 sandboxed WebAssembly functions callable from models at extension points.

## Open problems

- Numbers beyond 38 digits raise a clear LIMIT error; a big-number fallback is not built.
- Quantities have no units yet (money has currencies).
- The dev registry loads module TypeScript through Vite or a TS loader; production needs a
  bundle-sign-publish step (WP-16/WP-27).
- PowerSync sync rules (`infra/powersync/sync-rules.yaml`) reference tables that WP-07 will create.
- Existing Rust code was never formatted with one rustfmt config, so `cargo fmt --check` is not a
  gate yet; format once in a commit without logic changes, then add it to CI.

## Environment notes

- Rust via rustup (stable) with the wasm32-unknown-unknown target. Without it, build the
  development host: `node libs/kernel/kernel-rs/build.mjs --dev-cli` and set
  `EW_ENGINE_DEV_CLI=libs/kernel/kernel-rs/pkg/ew-engine-dev`.
- Docker runs the infra; ports 55432 (Postgres), 56379 (Valkey), 58080 (OpenFGA),
  58070/59070 (Restate), 58123 (ClickHouse), 58090 (PowerSync).
