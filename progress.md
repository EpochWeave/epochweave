# Progress

Last updated: 2026-12-20. Branch: `build/walking-skeleton` (pushed).
Status of every package, with notes: [work-packages.json](work-packages.json).

## Latest session (2026-12-20, Claude took over the branch)

Review fixes, committed separately:
1. Kernel (ABI 1 -> 2, money: needs owner approval before merge).
   - Bugs fixed: negative discount amounts were accepted; line amounts and percentage discounts
     ignored the caller's rounding; tax rates had no range check.
   - Added: several tax codes per line (`taxCodes`), compound tax, an optional `amountRounding`,
     document-level tax rounding (`taxRoundingLevel: "document"`), with exact rational maths
     and largest-remainder apportionment so lines always sum to the document total.
   - Output change: each line returns `taxes[]` (code, rate, base, tax) instead of `taxCode`.
   - Proof: 10 new hand-calculated golden vectors (21 total), Rust proptest properties
     (2,000 cases), wider native/WASM parity property. Clippy -D warnings clean.
2. WP-01 finished: CI workflow, `pnpm check:boundaries`, `pnpm check:provenance`.
   The provenance check ran against the reference codebase: 129 of our files vs 45,287, one
   match at the threshold (`libs/shared/utils/src/domain/ids.ts`, RFC 9562 UUIDv7 bit layout),
   allowlisted with a reason, pending review.
3. Dependencies: wildcard versions pinned to the versions in use; unused `@extism/extism`
   (release candidate) and `@gorules/zen-engine-wasm` removed (the WASM-sandbox package adds a
   stable Extism when it needs it).
4. AGENTS.md: sensitive-area rule (step 5 of "Start of every session") and updated Commands.

CI is green on this branch: all gates, including native/WASM parity for the kernel and rules,
and the provenance job. The first run caught a real gap: on a fresh checkout the Nx boundary
rule skipped itself (no cached project graph); `check:boundaries` now builds the graph first.

## Done

| Area | What works | Proof |
|---|---|---|
| WP-01 scaffold (partial) | pnpm + Nx monorepo, strict TS 6, ESLint boundary tags, generators, licence gate | `pnpm gates`, `pnpm check:licenses` |
| WP-02 infra | Postgres 17, Valkey, OpenFGA, Restate, ClickHouse, PowerSync, all healthy | `pnpm infra:up` |
| WP-05 layering (partial) | Layer resolution, ownership, element merge, three-way upgrade merge | 8 property/unit tests, `platform-layering` |
| WP-11 rules (partial) | JDM interpreter on ZEN; native binding and our own WASM build of the same zen-expression give bit-identical results; effective dating; plain sentences | 17 tests incl. 1000-run fractional property, `runtime-rules` |
| WP-12 kernel | Rust generic building blocks (no country logic) -> Node addon + WASM; golden vectors identical on both | 32 tests, `kernel-ts`; `pnpm check:kernel-purity` |
| WP-16 module system (partial) | Top-level `modules/`, manifests, semver install planner, install-time validation, tier rules, dev registry, `@ew/sdk/testing`, contract packages | 20 tests, `runtime-module-host`; 3, `sdk` |
| WP-21 payroll (partial) | Country-neutral `payroll` module + data-only `payroll-ke` rule pack | 5 tests `module-payroll`, 10 tests `module-payroll-ke` |

### Logic-layers refactor (latest instruction): acceptance

| Acceptance test | Result |
|---|---|
| No statutory names, rates or thresholds in libs/kernel | `pnpm check:kernel-purity`: ok. `payroll.rs` deleted. |
| Kernel parity on Node and WASM | `kernel-ts` parity suite green |
| Hand-calculated Kenyan payslips via module rules + kernel | 100k, 50k, 20k, 10k (SHIF minimum), 300k: all match to the cent |
| Future-dated version leaves past payslips alone | relief 3,000 from 2027-01-01: Dec 2026 PAYE 19,812.35, Jan 2027 PAYE 19,212.35 |
| Tenant rule changes the payslip without code | housing allowance 15% of basic for grade 4: net 66,255.65 |

Also added: AGENTS.md sections "Modules" and "Logic layers"; ADR 0006 "Kernel holds primitives;
business logic is data"; ADRs 0001 to 0008; docs/architecture.md.

### Custom and user-defined by design
Following the owner's note that this is a custom system: payroll has no built-in country. Tenants
(or the AI on their behalf) define allowances and deductions as decision tables (`payroll.items`),
can write their own statutory version, can disable a rule pack's version by patching `enabled`,
and pass any attributes (grade, department, ...) that their rules read. Tests cover each case.

## Deviations from the instructions (please confirm)
1. Kenyan rates live in a separate data-only module, `payroll-ke` (requires `payroll`), rather than
   inside `payroll`. Reason: payroll stays reusable for any country, and other countries' rule packs
   can be published by partners without server code. ADR 0006.
2. Module system work (WP-16) was pulled forward partially, because the refactor needed real
   installs. WP-05 was started before WP-03 (deferred) under the proceed-and-flag decision.
3. Valkey instead of Redis and no MinIO (licences, ADR 0002).

## Pending human review
- Needs human approval (money): kernel ABI 2 tax changes, commit "Kernel: fix document tax bugs...".
- Provenance allowlist entry for `ids.ts` (tools/provenance/allowlist.json).
- ADRs 0001 to 0008 (docs/adr/).
- WP-21 payroll results (money: AGENTS.md requires human approval) and the 2025-02 Kenyan values in
  `modules/payroll-ke/src/rules/statutory.ts` (bands, NSSF 6% with 8,000/72,000 limits, SHIF 2.75%
  min 300, AHL 1.5%, relief 2,400). Verify them against current law before any real use.
- WP-01, 02, 05, 11, 12, 16 (marked `review: pending` in work-packages.json).
- WP-03 stays deferred until a lawyer reviews the clean-room process.

## Next (in order, once reviewed)
1. WP-04 identity, WP-07 tenancy + data layer (RLS isolation tests), WP-06 change pipeline.
2. WP-10 events, WP-08 commands + API generation, WP-09 authz.
3. WP-11 remainder: validation at save; WP-16 remainder: persisted installs, upgrade, uninstall.
4. Then the walking-skeleton slice through apps (api, worker, web) and the AI gateway (ADR 0008).

## Open problems
- The dev registry loads module TypeScript through Vite (tests) or a TS loader; production needs a
  bundle-sign-publish step (WP-16/WP-27).
- PowerSync sync rules (`infra/powersync/sync-rules.yaml`) reference tables that WP-07 will create.
- Windows kernel build needs llvm-mingw for the Node import library (ADR 0005).
- Existing Rust code does not follow any rustfmt config, so `cargo fmt --check` is not a gate yet.
  Format the kernel once (one commit, no logic changes) and then add it to CI.

## Environment notes
- Rust via rustup (stable, windows-gnu host), target wasm32-unknown-unknown, wasm-bindgen-cli
  0.2.130 in ~/.cargo/bin, llvm-mingw in ~/.local/llvm-mingw (gendef + llvm-dlltool only).
- Docker Desktop runs the infra; ports 55432 (Postgres), 56379 (Valkey), 58080 (OpenFGA),
  58070/59070 (Restate), 58123 (ClickHouse), 58090 (PowerSync).
