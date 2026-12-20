# AGENTS.md

## Mission
Build an enterprise-grade platform where any business describes its processes and
gets a working, tested system assembled from pre-built blocks. Original code, our
own design. Businesses trust it with their money: correctness beats speed, always.
Target architecture: docs/architecture.md. Decisions: docs/adr/.

## How the system runs
- apps/api: NestJS (Fastify). Auth, tenant context (RLS), OpenFGA checks.
  GraphQL via GraphQL Yoga with a per-workspace schema generated from resolved
  metadata (cached by metadata version), plus REST at /rest and MCP at /mcp. Stateless.
- apps/worker: NestJS standalone context. Outbox relay, Restate service endpoints
  (workflows, agents, schedules), module event handlers (inbox). Stateless.
- apps/web: React SPA (Vite). apps/admin: internal console. apps/mobile: Expo +
  PowerSync (writes go through api).
- Infra (infra/compose.yml): PostgreSQL, Valkey (Redis protocol, BSD licence), Restate,
  OpenFGA, PowerSync, ClickHouse. Object storage is S3-compatible and configured per
  environment (MinIO is excluded: AGPL).
- Write path: auth -> tenant context -> OpenFGA -> resolved metadata -> ZEN
  validate -> XState transition -> Rust kernel calc -> ONE transaction (record +
  audit + outbox) -> relay -> handlers/workflows (exactly once via inbox).
- Change path: change set -> change pipeline -> new metadata version -> cache
  invalidation event -> schema and UI refresh without deploy.
- NestJS is the shell only. domain/ and application/ folders never import NestJS (lint-enforced).

## Repository structure
apps/      api, worker, web, admin, mobile (thin: wiring and config only)
libs/platform/   identity metadata layering change-pipeline tenancy data api-gen authz events commands ai-gateway
libs/runtime/    rules flows workflows wasm-host module-host
libs/kernel/     kernel-rs (Rust -> Node addon + WASM), kernel-ts (import as @ew/kernel)
libs/composer/   interview blueprint matching scenario-gen
libs/ui/         tokens components views editors
libs/sdk/        public module SDK (@ew/sdk) and module test harness (@ew/sdk/testing)
libs/contracts/  types shared by modules and platform, one package per contract (@ew/contracts/payroll)
libs/shared/     contracts (platform schemas) utils test-kit
modules/   installable module packages: core-objects (system); ledger stock billing payroll
           payroll-ke approvals documents etims mpesa messaging (official)
templates/ evals/ infra/ tools/generators/ docs/ specs/

Import paths: `@ew/<scope>/<name>` (see tsconfig.base.json). Nx project names: `<scope>-<name>`.
Every lib: src/domain, src/application, src/infrastructure, src/index.ts (only
public API), tests/unit, tests/integration, README.md.
Create libs only with `pnpm nx g @ew/tools:lib --scope=<scope> --name=<name>`
(or `node tools/scripts/new-lib.mjs <scope> <name> "<description>"`).
Dependency rules are enforced by @nx/enforce-module-boundaries (eslint.config.mjs):
- modules -> sdk, contracts, shared only. Never platform/runtime internals, the kernel or other
  modules. Kernel building blocks reach a module through ctx.kernel.
- Nothing imports from modules/ (lint-enforced) except that module's own tests. Modules are
  installed per workspace and loaded at runtime from the module registry.
- platform -> platform, kernel, shared. runtime -> platform, runtime, kernel, shared.
  Never modules, ui, composer.
- composer -> composer, sdk, libs tagged expose:composer (change-pipeline, ai-gateway), shared.
  Never the database directly.
- ui -> ui, shared only. kernel -> kernel only. apps -> any public API, never other apps.

## Modules
| Kind | Where | What it may contain |
|---|---|---|
| Platform | libs/platform, libs/runtime, libs/kernel | not a module: always there |
| System module | modules/core-objects | always installed, locked |
| Official module | modules/<key>, tier official | metadata, rules, flows, trusted TS server code; signed and reviewed |
| Partner/community module | registry, tier partner | metadata, rules and flows, plus Wasm at released extension points. No server code |
| Pattern/template | templates/ | no code: a module list plus configuration |

- A module is a versioned package: `modules/<key>/src/module.ts` default-exports
  `defineModule({ manifest, layer, server? })`.
- The module host (@ew/runtime/module-host) plans installs from the registry (requires + semver,
  dependency order), validates every package again at install time, stacks layers
  platform -> modules -> tenant and starts server services. Dev registry: modules/. Production:
  the signed marketplace registry.
- Test modules through the real install path: `createTestWorkspace({ install: ['payroll-ke'] })`
  from @ew/sdk/testing. Never import another module's source.
- Rule packs (country or industry rules, e.g. payroll-ke) are data-only modules that contribute
  decision models to another module's rule groups.

## Logic layers (where logic lives)
We build a custom system: everything a business can differ on is data that the business, a rule
pack, or the AI on the business's behalf defines. Four layers, from the bottom:
1. **Rust kernel** (libs/kernel): generic, parameterized building blocks only. Progressive bands,
   capped percentages, ordered adjustments, rounding (precision and mode as parameters), document
   tax maths, price resolution, FIFO/average costing, allocation, proration, period maths. It
   NEVER contains country, industry, statutory, company or product names, rates, bands,
   thresholds or codes (no PAYE, NSSF, SHIF, housing levy, VAT codes, eTIMS codes).
   `pnpm check:kernel-purity` enforces this. Results are identical on Node and WASM (parity tests).
2. **ZEN engine**: embedded and never modified. Native binding on the server; our own WASM build
   of the same zen-expression version in the browser; parity tested.
3. **Rules as data** (ZEN decision models in metadata): all business logic. Versioned through the
   change pipeline with `effectiveFrom`/`effectiveTo`. Written by module authors or tenants, or
   proposed by AI. A rule chooses which kernel building block to call and with which parameters.
   A calculation for a date uses the rules in force on that date, so old records recalculate
   with the rules of their time.
4. **Wasm custom code** (Extism) at released extension points, for what a decision model cannot
   express.

Escalation order when something new is needed: kernel parameters -> ZEN decision model -> Wasm
step -> a new generic kernel building block, only through a separate work package with an ADR
and human review. Modules hold the order of a calculation (payroll: earnings, contributions,
taxable pay, bands, reliefs), never its numbers. See docs/adr/0006-kernel-primitives-logic-as-data.md.

## Engineering standards (enterprise bar)
- Strict TypeScript: no `any`, no `!`, no unchecked casts. Validate every external
  input (API, webhook, file, AI output) with a zod schema at the boundary.
- Typed domain errors (`DomainError` in @ew/shared/utils) mapped to stable API error codes. Never swallow errors.
- Money as bigint minor units (`Money` in @ew/shared/utils), never floats. Store UTC, display tenant time zone.
- Optimistic locking on records (`version` column). Serializable transactions for ledger and stock.
  Idempotency keys on external mutations and payment callbacks.
- Audit every change: actor (user, or agent on behalf of user), before, after.
- Security: OWASP ASVS L2. Secrets only from env/vault. Rate limits everywhere.
- Versioned APIs and event schemas. Expand-then-contract migrations.
- Tests: unit (domain), integration (real Postgres), contract (between modules),
  property (fast-check invariants), e2e (UI, Playwright), load. Every failure path has a test.
- WCAG 2.2 AA. English and Swahili. TSDoc on public APIs. README per lib.

## Users and AI can do the same things
- Every capability is a typed command (@ew/platform/commands) used by UI, Weaver, agents, API and MCP alike.
- AI acts with the user's permissions (or the agent's assigned role, intersected with the user's). Never more.
- AI output is a change set the user can see and edit before applying.
- No AI-only features: every command needs a UI path and an AI/MCP tool (`pnpm check:parity`).

## AI and workflows (match Twenty's features and UX, write our own code)
- Triggers: record event, manual, schedule, webhook, module event.
- Actions: record ops, send email, HTTP request, code (JS compiled to Wasm),
  branches, iterator, AI agent, delay, form. Runs panel with step inputs/outputs.
- Workflows run on Restate and only orchestrate. Business rules never live in steps.
- AI chatbot with page context and an "Ask AI" permission. Agents get roles.
  Skills are reusable instructions. MCP at /mcp (OAuth or API key). Model choice
  per workspace through the model gateway (@ew/platform/ai-gateway): the workspace
  owner configures the provider, model and key and can change them at any time.

## Start of every session
1. Read progress.md and work-packages.json.
2. `pnpm infra:up`, then `pnpm gates` and confirm green before changing anything.
3. Pick the first `todo` package whose dependencies are `done`.
4. No spec in specs/WP-NN.md? Write it (and an ADR if needed), mark the package's
   `review` as `pending`, and continue (standing owner decision, 2026-12-20:
   proceed and flag for later human review instead of stopping).
5. Sensitive areas: money and the kernel (tax, pricing, ledger, stock, billing, payroll),
   permissions, tenant isolation, the layering and change pipeline, and the Wasm sandbox.
   Work on them may continue, but list every such change under "Needs human approval"
   in progress.md, mark the package's `review` as `pending`, and never merge it to `main`
   until the owner approves (see "Never").

## While working
- Write the acceptance tests from the spec first, then implement.
- One work package per session. Do not touch unrelated code.
- Prove features end to end (API + UI or API + worker), not only with unit tests.
- Commit in small steps with clear messages.

## End of every session
- All gates green. Update progress.md (done, next, open problems) and work-packages.json.
- Open a PR with a summary and request the reviewer agent.

## Clean-room rules (Twenty)
- Build sessions never open Twenty's source. Use docs/reference/twenty-*.md only.
- Study sessions (WP-03) write prose and diagrams only. No code, identifiers or tests.
  WP-03 is deferred until a lawyer has reviewed the clean-room process.
- Never copy code, names, comments or tests from Twenty or any AGPL/GPL project.

## Architecture rules (never break)
- Business logic lives in blocks, ZEN decision models, XState flows or Wasm at
  extension points. Never inside workflow steps.
- Every metadata change goes through the change pipeline.
- Components resolve by layer: platform -> modules (dependency order) -> tenant.
  Locked properties are never edited from a higher layer.
- Modules talk only through events (outbox) and released extension points.
- Tax, pricing, costing and payroll arithmetic only through @ew/kernel building blocks, with
  parameters from decision models. No rates, bands or thresholds in code.
- Every query is tenant-scoped. RLS stays on. New tables need isolation tests.

## Never
- Add a dependency outside the license allowlist (`pnpm check:licenses`).
- Disable, skip or weaken a failing test to get green.
- Store secrets in code. Call real payment or tax APIs outside sandbox mode.
- Merge changes to money, permissions, isolation or the sandbox without human approval.

## Commands
- Dev stack: `pnpm infra:up` (docker compose -f infra/compose.yml up -d --wait)
- All gates: `pnpm nx run-many -t typecheck lint test` (`pnpm gates`); with UI e2e: `pnpm gates:all`
- Only what changed: `pnpm nx affected -t lint test`
- Kernel build and parity: `pnpm kernel:build`, then `pnpm nx test kernel-ts` (the test target builds first)
- Rules WASM build: `pnpm nx build runtime-rules`
- Checks: `pnpm check` runs `check:licenses`, `check:kernel-purity`, `check:boundaries`
  (proves forbidden imports are rejected) and `check:provenance` (clean-room fingerprint
  comparison; needs `TWENTY_SRC`, otherwise skipped locally; `--self-test` checks the detector).
  Reviewed false positives go in tools/provenance/allowlist.json with a reason and human review.
- CI: .github/workflows/ci.yml runs every gate on each push and PR, builds the native and WASM
  kernel and rules, so native/WASM parity is always proven there, and runs provenance against
  the reference codebase. The kernel lint target also runs `cargo clippy -- -D warnings`.
- Module tests (real install path): `pnpm nx test module-payroll-ke`
- Rust toolchain: rustup stable, target wasm32-unknown-unknown, wasm-bindgen-cli 0.2.130. On
  Windows (gnu target) the kernel build generates a Node import library; see docs/adr/0005-rust-kernel-build.md.
- Added with their work packages (not present yet): `pnpm db:migrate`, `pnpm nx serve api|worker|web`,
  `pnpm check:parity`, `pnpm nx run evals:run`.
