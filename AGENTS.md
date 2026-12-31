# AGENTS.md

## Mission

Build an enterprise-grade platform where any business describes its processes and
gets a working, tested system assembled from pre-built blocks. Original code, our
own design. Businesses trust it with their money: correctness beats speed, always.
Target architecture: docs/architecture.md. Decisions: docs/adr/.

Direction (ADR 0043, 2026-12-26): EpochWeave is first the tool the owner uses to build and hand over
client systems. Phase 1 packages (WP-44 to WP-51) come first, in order; frozen areas are listed in
the ADR and are kept working but not extended. After WP-51, stop and report to the owner.

## How the system runs

- apps/api: NestJS (Fastify). Auth, tenant context (RLS), OpenFGA checks.
  GraphQL via GraphQL Yoga with a per-workspace schema generated from resolved
  metadata (cached by metadata version), plus REST at /rest and MCP at /mcp. Stateless.
- apps/worker: a NestJS application context (no HTTP routes) whose jobs are providers: outbox
  relay, event handlers (inbox; they start workflows), the workflow loop, schedules, the permission
  flush, exchange rates and workspace purges, on the shared composition `@ew/runtime/server`. Stateless.
- apps/web: React SPA (Vite), one folder per feature (apps/web/README.md says what goes where). apps/admin and apps/admin-api: the operator console, staff only (ADR 0031). apps/mobile: Expo +
  PowerSync (writes go through api).
- Infra (infra/compose.yml): PostgreSQL, Valkey (Redis protocol, BSD licence),
  OpenFGA, PowerSync, ClickHouse. Object storage is S3-compatible and configured per
  environment (MinIO is excluded: AGPL).
- Write path: auth -> tenant context -> OpenFGA -> resolved metadata -> validation
  models -> status flow transition -> calculation models -> ONE transaction (record +
  audit + outbox) -> relay -> handlers/workflows (exactly once via inbox).
- Change path: change set -> change pipeline -> new metadata version -> cache
  invalidation event -> schema and UI refresh without deploy.
- NestJS is the shell only. domain/ and application/ folders never import NestJS (lint-enforced).

## Repository structure

apps/ api, worker, web, admin, admin-api, module-cli, mobile (thin: wiring and config only)
libs/platform/ identity layering change-pipeline tenancy data api-gen authz events commands ai-gateway
libs/runtime/ flows workflows wasm-host module-host registry (what can be installed) console (what staff do)
server (wires it all for the API and the worker) http observability
libs/kernel/ logic engine: kernel-rs (Rust -> one WebAssembly build), kernel-ts (import as @ew/kernel)
libs/composer/ interview blueprint matching scenario-gen
libs/ui/ tokens components interface-kit (what an interface is written with)
libs/sdk/ public module SDK (@ew/sdk) and module test harness (@ew/sdk/testing)
libs/contracts/ types shared by modules and platform, one package per contract (@ew/contracts/<name>)
libs/shared/ contracts (platform schemas) utils
modules/ development registry: product modules built as real modules (accounting) and test
fixtures (fixture-*). See docs/adr/0020-product-modules-in-the-repository.md.
interfaces/ React pages published on their own and matched to each client's fields (ADR 0051)
templates/ evals/ infra/ tools/generators/ docs/ specs/

Import paths: `@ew/<scope>/<name>` (see tsconfig.base.json). Nx project names: `<scope>-<name>`.
Every lib: src/domain, src/application, src/infrastructure, src/index.ts (only
public API), tests/unit, tests/integration, README.md.
Create libs only with `pnpm nx g @ew/tools:lib --scope=<scope> --name=<name>`
(or `node tools/scripts/new-lib.mjs <scope> <name> "<description>"`).
Dependency rules are enforced by @nx/enforce-module-boundaries (eslint.config.mjs):

- modules -> sdk, contracts, shared only. Never platform/runtime internals, the kernel or other
  modules. Calculation models reach a module through ctx.models.
- Nothing imports from modules/ (lint-enforced) except that module's own tests. Modules are
  installed per workspace and loaded at runtime from the module registry.
- interfaces -> ui, shared only. Nothing imports from interfaces/; the app shows them in an isolated frame.
- platform -> platform, kernel, shared. runtime -> platform, runtime, kernel, shared.
  Never modules, ui, composer.
- composer -> composer, sdk, libs tagged expose:composer (change-pipeline, ai-gateway), shared.
  Never the database directly.
- ui -> ui, shared only. kernel -> kernel only. apps -> any public API, never other apps.

## Modules

| Kind                     | Where                                    | What it may contain                                                                            |
| ------------------------ | ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Platform                 | libs/platform, libs/runtime, libs/kernel | not a module: always there                                                                     |
| System module            | marketplace, tier system                 | always installed, locked                                                                       |
| Official module          | marketplace, tier official               | metadata, calculation models, flows, thin trusted TS server code; signed and reviewed          |
| Partner/community module | marketplace, tier partner                | metadata, calculation models and flows, plus Wasm at released extension points. No server code |
| Pattern/template         | templates/                               | no code: a module list plus configuration                                                      |

- A module is a versioned package: `modules/<key>/src/module.ts` default-exports
  `defineModule({ manifest, layer, server? })`.
- The module host (@ew/runtime/module-host) plans installs from the registry (requires + semver,
  dependency order), validates every package again at install time, stacks layers
  platform -> modules -> tenant and starts server services. Dev registry: modules/. Production:
  the signed marketplace registry.
- Test modules through the real install path: `createTestWorkspace({ install: ['fixture-calc-extension'] })`
  from @ew/sdk/testing for models; `createScenario({ install: ['accounting'], people: {...} })` for
  records, flows and workflows on a real database. A module's tests live in its own `tests/`.
  Never import another module's source.
- Module layout (the generator scaffolds it; accounting follows it): `src/module.ts` holds the
  manifest and lists the layer in order; one folder per business area; one file per object with
  everything about it (fields, flow, models, workflows, layout); builders in `src/shared/`;
  starter data as plain data in `src/data/`.
- Product modules may live in this repository (owner's decision, 2026-12-24, ADR 0020), built
  exactly like any module: create with `pnpm new-module <key> "<description>"`, imports only from sdk,
  contracts and shared, installed per workspace through the change pipeline, tested through the
  install path, with a spec in docs/specs/ that records the research behind it. Their rules are
  data. When a module needs something the platform lacks, add a generic block (spec, tests, ADR);
  never put the module's concepts in the engine or platform. Fixture modules keep the `fixture-`
  prefix and stay test-only.
- Extension packs (country, industry or partner rules) are data-only modules that patch another
  module's calculation models element by element.
- A module's manifest gives its catalog look: `summary` (one line), `icon` (a platform module icon)
  and `accent`, or a `logo` and `banner` image. Descriptions stay on the module's page.
- Settings (ADR 0025): a value a workspace may want to change (numbering, default terms, accounts)
  is a module setting (`settings:<namespace>`), read by models (`settings: { input: "<ns>.<key>" }`)
  and sequences (`patternSetting`). Workspace values are `workspace.<key>`: the company currency is
  `workspace.baseCurrency`, never a constant in a module.
- Money in other currencies (ADR 0026): mark a money field `convert` and the platform keeps its
  rate and base amount; models read the day's rate with `rates`. Reports are always in the base
  currency.

## Logic layers (where logic lives)

We build blocks, not products. Every business method is data; the engine only runs it.
See docs/adr/0009-logic-engine.md.

1. **Logic engine** (libs/kernel): exact numbers, a typed formula language, calculation models,
   decision tables, dated parameters, checks, examples, trace and limits. It NEVER contains a
   business concept or method: no tax, price, payroll, stock, discount or invoice logic, and no
   country, statutory or product names, rates or codes. `pnpm check:kernel-purity` enforces this.
   One WebAssembly build runs on servers, browsers and devices.
2. **Calculation models** (metadata, component type `model`): all business logic, including the
   method (inclusive or exclusive, order of steps, rounding points, conditions). Modules ship
   models; extension packs and tenants patch single elements (merge by element `id`); the AI
   edits them through the change pipeline. Values that other layers rely on declare a `type`
   (extension points). Every model carries examples with dates; a change that breaks one is
   blocked. Dated parameters select the version in force on the calculation date.
3. **Wasm custom code** at released extension points, for what a formula cannot express.

Escalation when something new is needed: a formula -> a decision table or function in the model
-> a new generic built-in function in the engine (domain-free, with an ADR, conformance cases and
human review) -> Wasm at an extension point. Module code only maps inputs and outputs.

## Engineering standards (enterprise bar)

- Strict TypeScript: no `any`, no `!`, no unchecked casts. Validate every external
  input (API, webhook, file, AI output) with a zod schema at the boundary.
- Typed domain errors (`DomainError` in @ew/shared/utils) mapped to stable API error codes. Never swallow errors.
- Code explains itself: clear names, small files, one job each. A comment says only what the code cannot, such as a reason, a unit
  or a limit. No history, no commented-out code.
- Money is never a float. Calculations use the engine's exact decimals (money carries its currency);
  stored amounts use `Money` in @ew/shared/utils. Store UTC, display tenant time zone.
- Optimistic locking on records (`version` column). Serializable transactions for ledger and stock.
  Idempotency keys on external mutations and payment callbacks.
- Audit every change: actor (user, or agent on behalf of user), before, after.
- Security: OWASP ASVS L2. Secrets only from env/vault. Rate limits everywhere.
- Versioned APIs and event schemas. Expand-then-contract migrations.
- Tests: unit (domain), integration (real Postgres), contract (between modules),
  property (fast-check invariants), e2e (UI, Playwright), load. Every failure path has a test.
- WCAG 2.2 AA. English and Swahili. TSDoc on public APIs. README per lib.
- UI: every building block (button, input, dialog, table, menu, ...) is a shadcn/ui component
  installed with the shadcn CLI into `libs/ui/components/src/shadcn` (from the repository root:
  `npx shadcn@latest add <name>`, style `radix-mira`) and never edited or hand-written. The look comes from
  `@ew/ui/tokens`. EpochWeave components (status thread, view bar, kanban) are composed from
  those parts in `libs/ui/components/src/components`. Screens use `@ew/ui/components` only.

## Users and AI can do the same things

- Every capability is a typed command (@ew/platform/commands) used by UI, Weaver, agents, API and MCP alike.
- AI acts with the user's permissions (or the agent's assigned role, intersected with the user's). Never more.
- AI output is a change set the user can see and edit before applying.
- No AI-only features: every command needs a UI path and an AI/MCP tool (`pnpm check:parity`).

## AI and workflows

- Triggers: record event, manual, schedule, webhook, module event.
- Actions: record ops, send email, HTTP request, code (JS compiled to Wasm),
  branches, iterator, AI agent, delay, form. Runs panel with step inputs/outputs.
- Workflows run durably on Postgres (ADR 0012) and only orchestrate. Business rules never live
  in steps; they live in models that steps and flows use.
- Connectors (ADR 0038): an outside service is a JSON definition (`connectors/` for the platform,
  `ew.connectors` for a workspace), never code. Its actions are workflow steps and assistant
  commands; requests go through the network guard; platform OAuth app secrets come only from
  `CONNECTOR_OAUTH_APPS`.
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
5. Sensitive areas: money and the logic engine (and any calculation model that moves money),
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

- All gates green. Update progress.md (done, next, open problems) and work-packages.json. progress.md keeps the
  last three sessions; older ones move to docs/progress/.
- Open a PR with a summary and request the reviewer agent.

## Original code

- Everything here is written by us, from our own specs and what clients need. Never open or copy the source of
  another product, nor its names, comments or tests, and nothing from an AGPL or GPL project.
- Never name another product as something EpochWeave is made after: not in code, comments, docs, commit messages
  or tests. Naming a service we connect to, a dependency or a public source of business practice is fine.
- The originality check compares every change with outside code. Its address is the repository secret
  `PROVENANCE_REFERENCE_REPO`, and nothing may print it: logs can be public.

## Architecture rules (never break)

- Business logic lives in calculation models, status flows or Wasm at extension points.
  Never inside workflow steps, module code or the engine.
- Every metadata change goes through the change pipeline.
- Components resolve by layer: platform -> modules (dependency order) -> tenant.
  Locked properties are never edited from a higher layer.
- Modules talk only through events (outbox) and released extension points.
- Every calculation (whatever the business: tax, price, cost, pay, commission, interest) is a
  calculation model evaluated by @ew/kernel. No methods, rates, bands or thresholds in code.
- Every query is tenant-scoped. RLS stays on. New tables need isolation tests.
- Fixed tables are queried with the typed builder (ADR 0035): `db.tx(tenantId, (q) => …)` inside a
  workspace, `db.appTx`/`db.appDb` for platform-wide tables, `db.ownerTx`/`db.ownerDb` for system
  work. Shared steps take the caller's `Query`, so they commit with it. SQL text goes only in the
  `sql` tag, never `.query('…')` (lint refuses it outside the schema and record code). After a
  migration that changes a table, run `pnpm db:types` and commit the generated file.
- A new worker loop is a job provider in apps/worker/src/jobs (extend `PeriodicJob`), listed in
  `WORKER_JOBS`; it starts on boot and stops before the pools close.
- Staff work lives only in apps/admin-api, @ew/platform/staff and the console services (ADR 0031).
  The customer API never gets staff routes. Every staff write takes a reason and appends to the
  staff action log in the same transaction; sensitive ones need a fresh authenticator code
  (`confirmCode`). Staff see inside a workspace only under a grant its owners approved.
- A workspace is deleted only by its own owners (typed name, 30-day wait, every owner emailed);
  staff never delete one. Staff help customers through the console's account actions, which log a
  reason and never reveal a password, token or reset link (ADR 0034). Platform features that staff
  can turn off go in the switch catalogue (`PLATFORM_SWITCHES`), never as ad hoc flags.
- HTTP hardening comes from @ew/runtime/http (ADR 0032): security headers, session cookies,
  origin checks, body parsing, log redaction. The web app never stores a session token where
  scripts can read it. `ew.audit_log` and the staff log stay append-only. Exports go through
  `csvLine`/`csvCell` so cells cannot run as spreadsheet formulas.

## Never

- Add a dependency outside the license allowlist (`pnpm check:licenses`).
- Disable, skip or weaken a failing test to get green.
- Store secrets in code. Call real payment or tax APIs outside sandbox mode.
- Merge changes to money, permissions, isolation or the sandbox without human approval.

## Commands

- Dev stack: `pnpm infra:up` (docker compose -f infra/compose.yml up -d --wait)
- All gates: `pnpm nx run-many -t typecheck lint test` (`pnpm gates`); with UI e2e: `pnpm gates:all`
- Only what changed: `pnpm nx affected -t lint test`
- Engine build: `pnpm kernel:build` (WebAssembly), then `pnpm nx test kernel-ts`. Engine conformance:
  `pnpm nx test kernel-rs` (models in libs/kernel/kernel-rs/conformance must pass their examples).
  Without the wasm32 target locally: `node libs/kernel/kernel-rs/build.mjs --dev-cli` and set
  `EW_ENGINE_DEV_CLI=libs/kernel/kernel-rs/pkg/ew-engine-dev` (development only; CI uses WebAssembly).
- Checks: `pnpm check` runs `check:licenses`, `check:kernel-purity`, `check:boundaries`
  (proves forbidden imports are rejected) and `check:provenance` (originality:
  a fingerprint comparison with outside code; needs `REFERENCE_SRC`, otherwise skipped locally; `--self-test` checks the detector).
  Reviewed false positives go in tools/provenance/allowlist.json with a reason and human review.
- CI: .github/workflows/ci.yml runs every gate on each PR and each push to `main`, builds the engine as
  WebAssembly and runs the conformance suite on it, and runs the originality check
  against outside code. The kernel lint target also runs `cargo clippy -- -D warnings`.
- Module install path end to end: `pnpm nx test module-fixture-calc-extension`
- Table types: `pnpm db:types` regenerates libs/platform/tenancy/src/infrastructure/db-types.ts from
  the migrations; `pnpm db:types --verify` (in CI) fails when it is stale.
- Database integration tests need Postgres: `pnpm infra:up` (or any server with
  `EW_TEST_ADMIN_URL` set to a role that can create databases and roles).
- Rust toolchain: rustup stable with the wasm32-unknown-unknown target.
- Added with their work packages (not present yet): `pnpm db:migrate`, `pnpm nx serve api|worker|web`,
  `pnpm check:parity`, `pnpm nx run evals:run`.
