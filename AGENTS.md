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
- Infra (infra/compose.yml): PostgreSQL, Redis, Restate, OpenFGA, PowerSync,
  ClickHouse, MinIO (S3).
- Write path: auth -> tenant context -> OpenFGA -> resolved metadata -> ZEN
  validate -> XState transition -> Rust kernel calc -> ONE transaction (record +
  audit + outbox) -> relay -> handlers/workflows (exactly once via inbox).
- Change path: change set -> change pipeline -> new metadata version -> cache
  invalidation event -> schema and UI refresh without deploy.
- NestJS is the shell only. domain/ and application/ folders never import NestJS (lint-enforced).

## Repository structure
apps/      api, worker, web, admin, mobile (thin: wiring and config only)
libs/platform/   identity metadata layering change-pipeline tenancy data api-gen authz events commands ai-gateway
libs/runtime/    rules flows workflows wasm-host
libs/kernel/     kernel-rs (Rust -> Node addon + WASM), kernel-ts (import as @ew/kernel)
libs/modules/    core-objects ledger stock billing payroll approvals documents etims mpesa messaging
libs/composer/   interview blueprint matching scenario-gen
libs/ui/         tokens components views editors
libs/sdk/        public module SDK and CLI
libs/shared/     types contracts utils test-kit
templates/ evals/ infra/ tools/generators/ docs/ specs/

Import paths: `@ew/<scope>/<name>` (see tsconfig.base.json). Nx project names: `<scope>-<name>`.
Every lib: src/domain, src/application, src/infrastructure, src/index.ts (only
public API), tests/unit, tests/integration, README.md.
Create libs only with `pnpm nx g @ew/tools:lib --scope=<scope> --name=<name>`
(or `node tools/scripts/new-lib.mjs <scope> <name> "<description>"`).
Dependency rules are enforced by @nx/enforce-module-boundaries (eslint.config.mjs):
- modules -> sdk, kernel, shared only. Never platform/runtime internals or other modules.
- platform -> platform, kernel, shared. runtime -> platform, runtime, kernel, shared.
  Never modules, ui, composer.
- composer -> composer, sdk, libs tagged expose:composer (change-pipeline, ai-gateway), shared.
  Never the database directly.
- ui -> ui, shared only. kernel -> kernel only. apps -> any public API, never other apps.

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
- Tax, pricing and costing only through @ew/kernel.
- Every query is tenant-scoped. RLS stays on. New tables need isolation tests.

## Never
- Add a dependency outside the license allowlist (`pnpm check:licenses`).
- Disable, skip or weaken a failing test to get green.
- Store secrets in code. Call real payment or tax APIs outside sandbox mode.
- Merge changes to money, permissions, isolation or the sandbox without human approval.

## Commands
- Dev stack: `pnpm infra:up` (docker compose -f infra/compose.yml up -d --wait)
- Database schema: `pnpm db:migrate`
- Run apps: `pnpm nx serve api`, `pnpm nx serve worker`, `pnpm nx serve web`
- All gates: `pnpm nx run-many -t typecheck lint test` (`pnpm gates`); with UI e2e: `pnpm gates:all`
- Only what changed: `pnpm nx affected -t lint test`
- Isolation suite: `pnpm nx test platform-tenancy`
- Kernel build and parity: `pnpm kernel:build` then `pnpm nx test kernel-ts`
- Boundaries negative check: `pnpm check:boundaries`
- Licenses: `pnpm check:licenses`. Provenance: `pnpm check:provenance` (needs TWENTY_SRC in CI only)
- Evals: `pnpm nx run evals:run`
