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

## Session 2 (2026-12-20, afternoon): platform foundation

Owner: "proceed with the rest; decisions yes". Recorded: ADR 0009 approved; exact big numbers;
local wasm32 target still unavailable here (CI builds WebAssembly).

| Package                         | Result                                                                                                                                                                                                                                   | Proof                                               |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Engine                          | Exact numbers of any size (limit ~1,200 digits, LIMIT error); licence gate covers Rust crates                                                                                                                                            | `kernel-rs`, `pnpm check:licenses`                  |
| WP-06 change pipeline           | Every metadata change checked against the whole workspace: schemas, layering, references, models (type check + all examples), module install/upgrade (three-way merge)/uninstall, data loss approval; versions, rollback; Postgres store | `platform-change-pipeline`, `runtime-module-host`   |
| WP-07 tenancy + data            | Forced row-level security, runtime role without BYPASSRLS, per-tenant schemas; storage planned from metadata; records with validation, optimistic locking, audit and outbox in one transaction                                           | `platform-tenancy`, `platform-data` (real Postgres) |
| WP-04 identity                  | Accounts, workspace owner on sign-up, Argon2id, hashed session and invitation tokens, roles with a guaranteed owner                                                                                                                      | `platform-identity`                                 |
| WP-10 events                    | Versioned contracts, outbox relay (SKIP LOCKED), exactly-once inbox, retries and dead letters                                                                                                                                            | `platform-events`                                   |
| WP-08 commands + API generation | Typed commands with permissions and agent scopes, parity test, MCP tools, OpenAPI, GraphQL SDL                                                                                                                                           | `platform-commands`, `platform-api-gen`             |

CI runs a Postgres service for the integration tests.

## Done

| Area                                   | What works                                                                                                        | Proof                                                  |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| WP-01 scaffold                         | Monorepo, strict TS 6, boundary tags, generators, licence gate (npm and Rust), CI, boundary and provenance checks | `pnpm gates`, `pnpm check`                             |
| WP-02 infra                            | Postgres 17, Valkey, OpenFGA, Restate, ClickHouse, PowerSync                                                      | `pnpm infra:up`                                        |
| WP-04 identity (partial)               | See above; missing OIDC, password reset, MFA                                                                      | `platform-identity`                                    |
| WP-05 layering (partial)               | Layer resolution, ownership, element merge, three-way upgrade merge                                               | `platform-layering`                                    |
| WP-06 change pipeline (partial)        | See above; missing storage plan inside apply, sandbox copies                                                      | `platform-change-pipeline`                             |
| WP-07 tenancy + data (partial)         | See above; missing restore, keyset paging for huge tables                                                         | `platform-tenancy`, `platform-data`                    |
| WP-08 commands (partial)               | See above; missing the running API (apps/api)                                                                     | `platform-commands`, `platform-api-gen`                |
| WP-10 events                           | See above                                                                                                         | `platform-events`                                      |
| WP-11 models in the platform (partial) | `model` components, element-level layering, `ctx.models`                                                          | `runtime-module-host`, `module-fixture-calc-extension` |
| WP-12 logic engine                     | Typed formula language, calculation models, exact numbers, trace, limits, WebAssembly                             | `kernel-rs`, `kernel-ts`, `pnpm check:kernel-purity`   |
| WP-16 module system (partial)          | Install planner, validation, tiers, dev registry, `@ew/sdk/testing`, registry adapter for the pipeline            | `runtime-module-host`, `sdk`                           |

## Pending human review

- ADRs 0001 to 0004 and 0008 (0009 approved by the owner).
- Provenance allowlist entry for `libs/shared/utils/src/domain/ids.ts`.
- Security-sensitive packages (permissions, isolation): WP-04, WP-07, WP-08 are `review: pending`.
- WP-03 stays deferred until a lawyer reviews the clean-room process.

## Next (in order)

1. apps/api: Fastify shell with auth middleware (sessions), rate limits, REST and MCP over the
   command bus, GraphQL Yoga with the generated schema; a worker app running the event relay.
2. WP-09 permissions on OpenFGA (record sharing, agent scopes) behind the command bus.
3. Wire the storage plan into change-pipeline apply (metadata change -> DDL in one flow).
4. WP-13 status flows (XState, guards from validation models), WP-14 workflows (Restate),
   WP-15 Wasm host.
5. WP-23/24 design system and web app (layer-aware editors, model editor with diagnostics and
   trace), WP-26 AI composer on top of the commands.

## Open problems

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
