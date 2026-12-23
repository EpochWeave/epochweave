# AI agent build plan: business-system platform

Dec 20, 2026 · @VincentNdegwa

## Summary

**A coding agent (Claude Code) builds the platform as an original codebase in our own monorepo design. Twenty is studied as a reference, not copied.** The agent learns from what Twenty does well (a metadata-driven core, APIs generated from metadata, customizable views and a clean design), then implements those ideas in our stack: hybrid tenancy, layered modules, ZEN rules, XState flows, Restate workflows, an outbox, OpenFGA, Wasm extensions, offline sync and the AI composer.

The platform is planned and launched as one system. The work-package order below is build order only, because each package depends on the ones before it. It does not mean product versions.

This plan relies on the architecture in the companion doc, [AI business-system builder: go or no-go](https://claude.ai/artifact/QwpB8qgacLGF4TyQXVxYYn).

## Twenty as a reference

**Reference build: the agent studies Twenty’s design and behaviour, writes notes in its own words, and builds original code from those notes.** This fits because our technology differs at almost every layer, because we want our own repo standard, and because it keeps the code fully ours. If the product were built on Twenty’s AGPL code and offered to others, it would have to be [open-sourced or commercially licensed](https://beton-marketing-site.vercel.app/blog/twenty-crm-pricing-teardown/).

### Why your workflow-first attempt failed and Twenty works

Twenty starts from the data model, not from automations. Its objects, fields, relations, permissions and views are metadata, and the API and UI are generated from that metadata. Workflows sit on top as a convenience layer, and Twenty even caps them per workspace at [100 runs a minute (soft) and 5,000 runs an hour (hard)](https://docs.twenty.com/user-guide/workflows/how-tos/need-more-help/workflows-faq).

A Zapier-style system puts business logic inside chains of triggers and actions. That gives you no transactions, no constraints and no single place where rules live. Our design keeps Twenty’s order and makes it stricter:

- data model first
- business rules in blocks and decision models
- status flows on records
- workflows only for orchestration across steps and time

### What the agent learns from Twenty

| Twenty strength              | What to study                                                                                                                                                        | How we implement it                                             |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Metadata-driven core         | How object and field metadata drives storage, API and UI                                                                                                             | Our layered metadata registry (platform → modules → tenant)     |
| APIs generated from metadata | How the [GraphQL schema is generated at runtime](https://raw.githubusercontent.com/api-evangelist/twenty/refs/heads/main/graphql/twenty-graphql.md) and kept in sync | Our API generator: GraphQL, REST and MCP from resolved metadata |
| Workspace migrations         | How [metadata changes become DDL](https://pyshine.com/Twenty-Metadata-Engine-Source-Tour/) safely                                                                    | Our change pipeline with Atlas plans, sandbox and rollback      |
| Views and layouts            | How table and kanban views, filters, groups and layouts are stored and edited                                                                                        | Our view engine with layer-aware merge                          |
| Workflow editor              | The builder UX: triggers, steps, runs panel                                                                                                                          | Our editor on top of Restate, for orchestration only            |
| Apps SDK                     | How [apps declare objects, logic, UI and agents](https://docs.twenty.com/getting-started/core-concepts/apps)                                                         | Our module SDK with manifests, contracts and Wasm code          |
| Design                       | Visual language, density, navigation, command menu                                                                                                                   | Our own design system on MIT-licensed primitives                |

### Clean-room rules

1. **Study sessions and build sessions are separate.** Study sessions read Twenty’s docs and source and write notes in `docs/reference/`. The notes describe behaviour and patterns in prose and diagrams, never code.
2. **Build sessions read only our notes, specs and ADRs**, never Twenty’s source.
3. **No copied code, identifiers, comments or tests** from Twenty. Ever.
4. **A CI provenance check** compares new code against Twenty’s source and fails on suspicious similarity.
5. **Dependencies come from a license allowlist** (MIT, Apache-2.0, BSD, ISC, MPL-2.0). AGPL and GPL packages are blocked.

This lowers legal risk but doesn’t remove it. Have a lawyer review the process before the first study session.

## Going beyond Twenty

**Twenty is a strong, customizable CRM. Our platform takes its ideas further, so any kind of business system can be built and kept correct.**

| Area                 | Twenty                                                                                                                        | Our platform                                                                                                                    |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Data model           | Custom objects and fields, with [a PostgreSQL schema per workspace](https://pyshine.com/Twenty-Metadata-Engine-Source-Tour/)  | Layered metadata (platform → modules → tenant), ownership per property, shared typed core tables plus per-tenant custom schemas |
| Customization safety | Edits apply directly to the workspace                                                                                         | Every change goes through one pipeline: checks, Atlas plan, sandbox, scenario tests, preview, versioned apply, rollback         |
| Extensions           | [TypeScript apps with logic functions in isolated Node processes](https://docs.twenty.com/getting-started/core-concepts/apps) | Modules with manifests, dependencies, contracts and upgrade merge. Custom code runs as Wasm at released extension points.       |
| Business logic       | CRM objects. Logic lives in code or workflows                                                                                 | Business blocks (ledger, stock, billing, payroll), ZEN decision models, XState status flows                                     |
| Workflows            | Triggers and actions on [BullMQ](https://www.mintlify.com/twentyhq/twenty/developers/architecture), with workspace run limits | Durable orchestration on Restate. Business rules never live in workflow steps.                                                  |
| Events               | Database events queued as jobs                                                                                                | Transactional outbox and inbox, exactly-once handlers                                                                           |
| Permissions          | Roles. Advanced permissions are under an enterprise license                                                                   | OpenFGA: tenant roles, record sharing, agent scopes                                                                             |
| AI                   | Chatbot, agents, MCP server                                                                                                   | AI composer: interview, blueprint, change sets, scenario tests, schema matching                                                 |
| Offline              | None                                                                                                                          | PowerSync + SQLite, with the Rust kernel and ZEN in WASM on device                                                              |
| Local compliance     | None for Kenya                                                                                                                | eTIMS, M-Pesa Daraja and statutory payroll, as modules                                                                          |
| Marketplace          | Apps published to workspaces                                                                                                  | Modules, blueprints and views with an install planner, three-way upgrade merge, review and payouts                              |

## How the agent works

**The agent works in short sessions against written specs. Every session starts by reading the repo’s state files and ends by leaving them updated, with all tests green.** This follows Anthropic’s guidance for long-running agents: each [new session begins with no memory of the last one](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents), so progress has to live in files, and a [context window that fills up degrades quality](https://code.claude.com/docs/en/best-practices?ref=t01.li).

### Files the agent reads and maintains

| File                                         | Purpose                                                                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `AGENTS.md` (and `CLAUDE.md` pointing to it) | Standing rules: architecture, repo conventions, commands, clean-room rules, what never to do                       |
| `docs/architecture.md`                       | The target architecture from the go/no-go doc                                                                      |
| `docs/adr/NNNN-*.md`                         | Architecture decision records. One per significant choice, written before coding.                                  |
| `docs/reference/twenty-*.md`                 | Study notes on Twenty’s patterns, in our own words with no code. Build sessions read these, never Twenty’s source. |
| `specs/WP-NN.md`                             | One spec per work package: goal, reference notes to read, design, acceptance tests                                 |
| `work-packages.json`                         | Every package with status (todo, in progress, done, blocked), dependencies and the test command that proves it     |
| `progress.md`                                | Running log: what the last session did, what’s next, open problems                                                 |

### Session loop

1. Read `AGENTS.md`, `progress.md` and `work-packages.json`, and run the full test suite to confirm a green start.
2. Pick the first `todo` package whose dependencies are `done`.
3. If it has no spec, write `specs/WP-NN.md` (and an ADR if needed) and stop for human review.
4. If the spec is approved, write the failing acceptance tests first, then implement until they pass.
5. Run typecheck, lint, unit, integration and end-to-end tests, plus the scenario suite once it exists.
6. Open a pull request with a summary. A separate reviewer agent checks security, tenant isolation and spec fit.
7. Update `progress.md` and `work-packages.json`, then commit.

The very first session is different. It scaffolds the monorepo from the layout below, sets up CI with every gate, and writes `work-packages.json`. Study sessions (WP-03) run as their own sessions and only produce reference notes.

### Where a human must decide

- A lawyer’s review of the clean-room process before the first study session
- The reference notes, checked to confirm they contain no code before build sessions use them
- Every ADR, and every spec for the metadata engine, layering, tenancy and the ledger
- Merges that touch tenant isolation, permissions, money or the Wasm sandbox
- The 100 business descriptions for the AI test set, written by people who know real Kenyan businesses
- Security review and go-live

## Repository standard

**One pnpm + Nx monorepo. Thin deployable apps, many small libraries, and dependency rules enforced in CI, so the codebase stays easy to navigate as it grows.** Nx lets you [tag projects and declare which tags may depend on which](https://nx.dev/docs/features/enforce-module-boundaries), and its lint rule fails the build when an import breaks those rules.

### Layout

```
platform/
  AGENTS.md  CLAUDE.md  progress.md  work-packages.json
  nx.json  pnpm-workspace.yaml  tsconfig.base.json
  apps/                  # thin: wiring and config only, no business logic
    api/                 # NestJS: GraphQL, REST, MCP gateway (stateless, scales out)
    worker/              # Restate services, outbox relay, background jobs (scales out)
    web/                 # React web app
    mobile/              # Expo app (offline)
    admin/               # internal operations console
  libs/
    platform/            # tag scope:platform
      identity/  metadata/  layering/  change-pipeline/  tenancy/
      data/  api-gen/  authz/  events/
    runtime/             # tag scope:runtime
      rules/  flows/  workflows/  wasm-host/
    kernel/              # tag scope:kernel
      kernel-rs/         # Rust crate -> Node addon + WASM
      kernel-ts/         # typed TypeScript bindings
    modules/             # tag scope:module, one lib per business module
      core-objects/  ledger/  stock/  billing/  payroll/  approvals/
      documents/  etims/  mpesa/  messaging/
    composer/            # tag scope:composer
      interview/  blueprint/  matching/  scenario-gen/
    ui/                  # tag scope:ui
      tokens/  components/  views/  editors/
    sdk/                 # tag scope:sdk, the public module SDK and CLI
    shared/              # tag scope:shared
      types/  contracts/  utils/  test-kit/
  templates/             # starter blueprints
  evals/                 # 100 business descriptions + expected results
  infra/                 # compose, Restate, OpenFGA, PowerSync, ClickHouse, CI
  tools/generators/      # Nx generators that create libs, modules, WPs in the standard shape
  docs/  architecture.md  adr/  reference/  specs/
```

### Inside every library

```
libs/<scope>/<name>/
  src/
    domain/          # entities, value objects, rules (no framework, no I/O)
    application/     # use cases, ports (interfaces)
    infrastructure/  # adapters: database, Restate, OpenFGA, HTTP
    index.ts         # the only public API, everything else is private
  tests/  unit/  integration/
  README.md          # purpose, public API, owner
```

Nx generators create every new library in this shape, so all of them look the same.

### Dependency rules (enforced in CI)

| Code tagged      | May depend on                                     | Never on                                                                    |
| ---------------- | ------------------------------------------------- | --------------------------------------------------------------------------- |
| `scope:shared`   | `shared`                                          | anything else                                                               |
| `scope:kernel`   | nothing (pure Rust and bindings)                  | everything                                                                  |
| `scope:platform` | `platform`, `kernel`, `shared`                    | `module`, `composer`, `ui`                                                  |
| `scope:runtime`  | `platform` public APIs, `kernel`, `shared`        | `module`, `composer`, `ui`                                                  |
| `scope:sdk`      | `platform` and `runtime` public APIs, `shared`    | internals of any lib                                                        |
| `scope:module`   | `sdk`, `kernel`, `shared`                         | `platform` or `runtime` internals, other modules (they talk through events) |
| `scope:composer` | `sdk`, the change pipeline’s public API, `shared` | the database or tenant data directly                                        |
| `scope:ui`       | `shared`                                          | server code                                                                 |
| apps             | any public API                                    | other apps                                                                  |

### Why it scales

- `api` and `worker` are stateless and scale out independently. Heavy work moves to the worker, never the request path.
- Modules can’t reach into each other or the platform, so new modules (ours or third-party) add no hidden coupling.
- Nx builds and tests only what a change affects, and caches the rest. CI stays fast as the repo grows.
- A library can move into its own service later without rewriting its callers, because it’s only ever used through `index.ts` and events.

## How the system runs

**Two stateless NestJS processes (`api` and `worker`) sit in front of PostgreSQL, Restate and OpenFGA. Every write commits its data, audit record and events in one transaction.**

### Processes

| Process        | What it is                                                                                                                                              | What it does                                                                                                                                       | Scales by                            |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `api`          | New NestJS app, Fastify adapter                                                                                                                         | Auth, tenant context, OpenFGA checks, GraphQL (Yoga, schema built per workspace from metadata and cached by metadata version), REST, MCP at `/mcp` | More replicas behind a load balancer |
| `worker`       | NestJS standalone app (no HTTP controllers)                                                                                                             | Outbox relay, Restate service endpoints for workflows and agents, module event handlers (inbox), scheduled jobs                                    | More replicas, by queue depth        |
| Restate server | Infra process                                                                                                                                           | Durable log for workflows, waits, retries and agent steps                                                                                          | Clustered                            |
| `web`          | React app on a CDN                                                                                                                                      | UI, calling GraphQL and REST                                                                                                                       | CDN                                  |
| `mobile`       | Expo app                                                                                                                                                | Local SQLite with PowerSync. Writes go through `api` so rules still apply.                                                                         | Devices                              |
| `admin`        | Internal React app                                                                                                                                      | Tenant support, module review, billing                                                                                                             | —                                    |
| Data and infra | PostgreSQL (primary + read replicas), Redis (metadata cache, sessions, rate limits), OpenFGA, PowerSync service, ClickHouse, S3-compatible file storage | Storage, permissions, sync, analytics                                                                                                              | Managed services                     |

### A write, step by step

1. Request arrives at `api`, the user is authenticated, and the tenant context is set (RLS on).
2. OpenFGA checks the permission.
3. The resolved metadata (cached) defines the object, its layers and its rules.
4. ZEN validates. XState checks the status transition. The Rust kernel calculates tax and pricing.
5. One PostgreSQL transaction writes the record, the audit entry and the outbox events.
6. After commit, the relay in `worker` delivers events to module handlers and Restate workflows, exactly once.

### A change to the system, step by step

A change set from a user, the AI or a module goes through the change pipeline. It produces a new metadata version, and an event invalidates caches so the API schema and UI refresh without a deploy.

### Environments and deployment

- Environments: local (Docker Compose), short-lived per pull request in CI, staging, production, with an in-country hosting option for regulated customers.
- Containers on Kubernetes. `api` and `worker` autoscale. Database migrations follow expand-then-contract, so deployments never take the system down.
- Observability: OpenTelemetry traces, structured logs carrying tenant, user and request IDs, metrics and alerts. A separate audit log records every business change.

## Engineering standards

**The bar is enterprise software that businesses trust with their money. Every rule below is checked in CI or in review.**

| Area           | Standard                                                                                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Types          | Strict TypeScript. No `any`, no non-null assertions, no unchecked casts. Every external input (API, webhook, file, AI output) is validated with a schema at the boundary. |
| Errors         | Typed domain errors, mapped to stable API error codes. Nothing is silently swallowed. Every failure path has a test.                                                      |
| Money and time | Money in minor units or decimals, never floating point. Timestamps stored in UTC and shown in the tenant’s time zone.                                                     |
| Consistency    | Optimistic locking on records. Ledger and stock postings run in serializable transactions. Idempotency keys on every external mutation and payment callback.              |
| Audit          | Every change records who made it (a user, or an agent acting for a user), what changed, and the before and after values.                                                  |
| Security       | OWASP ASVS Level 2 as the target. Secrets in a vault. Encryption in transit and at rest. Rate limits. Dependency and container scanning.                                  |
| Compatibility  | Versioned APIs and event schemas. Expand-then-contract migrations. No breaking change without a new major version.                                                        |
| Performance    | Proposed budget: p95 under 200 ms for reads and 400 ms for writes at target load, checked by load tests in CI.                                                            |
| Testing        | Unit tests for domain code, integration tests on real PostgreSQL, contract tests between modules, property tests for invariants, end-to-end UI tests, load tests.         |
| UI quality     | WCAG 2.2 AA accessibility. English and Swahili from day one.                                                                                                              |
| Documentation  | A README for every library, TSDoc on every public API, and an ADR for every architectural decision.                                                                       |

## Users and AI can do the same things

**The AI only helps and speeds things up. Everything an agent or Weaver can do, a user can also do by hand, and with the same permissions.**

- **One command layer.** Every capability is a typed command (create object, add field, set rule, move a record to the next status, install module, run workflow). The UI, the AI composer, in-app agents, the API and MCP all call the same commands.
- **Permission parity.** AI acts with the permissions of the user it works for, or of a role assigned to the agent. Never more.
- **Visible and editable.** Every AI change appears as the same change set a user could build in the editors. The user can edit it before applying it.
- **No AI-only features.** A CI check confirms that every command has a UI path as well as an AI and MCP tool.

## AI and workflows: Twenty’s model, our implementation

**We match Twenty’s AI and workflow features and user experience, rebuilt in our own code (clean-room) on durable engines.**

| Twenty feature                                                                                        | Ours                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Triggers: [record event, manual, schedule, webhook](https://docs.twenty.com/llms-full.txt)            | The same four, plus events from installed modules                                                                                                                                                    |
| Actions: record operations, send email, HTTP request, code, branches, iterator, AI agent, delay, form | The same set. Code steps are written in JavaScript and run as Wasm, the approach [Shopify uses for partner JavaScript](https://shopify.engineering/javascript-in-webassembly-for-shopify-functions). |
| Runs panel with statuses and step inputs and outputs                                                  | The same, and runs resume after crashes because they run on Restate                                                                                                                                  |
| AI chatbot that uses page context, needs an “Ask AI” permission and acts with the user’s permissions  | The same                                                                                                                                                                                             |
| Agents assigned a role under Settings, with “Assignable to Agents” turned on for that role            | The same, with roles stored in OpenFGA                                                                                                                                                               |
| Skills as reusable instructions for agents                                                            | The same, published and installable like modules                                                                                                                                                     |
| MCP server at `/mcp` with OAuth or API key                                                            | The same                                                                                                                                                                                             |
| Workspace choice of AI models from several providers                                                  | The same, through our model gateway                                                                                                                                                                  |
| Not in Twenty                                                                                         | Weaver, the AI composer: interview, blueprint, change sets through the pipeline, scenario tests                                                                                                      |

## Work packages

**31 packages, each finished only when its acceptance test passes in CI.** Packages that don’t depend on each other can run in parallel sessions in separate git worktrees.

| ID    | Package                                                                                                                                                                                                | Depends on         | Done when                                                                                                                         |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| WP-01 | Repo scaffold: pnpm + Nx, tags and boundary rules, strict TypeScript, generators, CI, license allowlist, provenance check                                                                              | —                  | CI is green on the skeleton, and a deliberately forbidden import fails the build                                                  |
| WP-02 | Local infra: PostgreSQL, Redis, Restate, OpenFGA, PowerSync, ClickHouse                                                                                                                                | 01                 | One command starts everything, and health checks pass                                                                             |
| WP-03 | Twenty study notes: metadata engine, API generation, migrations, views, workflow editor, apps SDK, design (prose only)                                                                                 | 01                 | A human confirms the notes contain no code                                                                                        |
| WP-04 | Identity and workspaces: sign-up, users, invitations, sessions, OIDC SSO                                                                                                                               | 01, 02             | Auth end-to-end tests pass. Sessions never cross workspaces.                                                                      |
| WP-05 | Layered metadata registry: layers, component IDs, resolution, merge for views and forms, ownership per property                                                                                        | 01, 03             | Property tests: top layer wins, views merge by element ID, removing a layer reveals the one below, locked properties refuse edits |
| WP-06 | Change pipeline: change sets, static checks, Atlas plan and lint, sandbox copy, versioning, rollback                                                                                                   | 02, 05             | Destructive change blocked without approval. Rollback restores schema and data.                                                   |
| WP-07 | Hybrid tenancy and data layer: shared core tables with `tenant_id` + RLS, per-tenant schemas, dynamic DDL, query builder                                                                               | 05                 | Cross-tenant leak tests all fail to read other tenants’ data                                                                      |
| WP-08 | Command layer and API generation: typed commands shared by UI, AI and API, plus GraphQL, REST and MCP from resolved metadata, plus the CI parity check                                                 | 05, 07             | Adding a field through the pipeline appears in all three APIs without a deploy                                                    |
| WP-09 | Permissions on OpenFGA: tenant roles, record sharing, agent scopes                                                                                                                                     | 04, 07             | Permission matrix tests pass. AI agents can never exceed the user they act for.                                                   |
| WP-10 | Events: outbox, relay, inbox, versioned event contracts                                                                                                                                                | 07                 | Killing the relay mid-flight loses no events, and no handler runs twice                                                           |
| WP-11 | Rules: ZEN Engine bound to metadata types, validation at save, plain-sentence rendering                                                                                                                | 05                 | The same fixtures give identical results in Node and WASM                                                                         |
| WP-12 | Rust kernel: tax, pricing, discounts, stock costing → Node addon + WASM                                                                                                                                | 01                 | Golden test vectors match exactly on both targets, with decimal-exact money                                                       |
| WP-13 | Status flows: XState JSON flows on objects, guards from ZEN, transitions permission-checked                                                                                                            | 09, 11             | Invalid transitions rejected on server and client                                                                                 |
| WP-14 | Workflows on Restate: interpreter, waits, approvals, AI steps                                                                                                                                          | 10, 13             | A workflow survives a server restart mid-run and resumes                                                                          |
| WP-15 | Wasm host on Extism: extension points, memory and time limits, scoped host functions                                                                                                                   | 05, 09             | Hostile plugins (infinite loop, memory bomb, cross-tenant read) are contained                                                     |
| WP-16 | Module system and SDK: manifests, dependencies, contracts, install planner, three-way upgrade merge, uninstall and archive                                                                             | 06, 10, 15         | Install, upgrade and uninstall round-trip cleanly on a workspace with customizations                                              |
| WP-17 | Core objects module: Party, Item, Account, Document, Payment, Location, Person, Asset                                                                                                                  | 16                 | Other modules extend these objects without duplicating them                                                                       |
| WP-18 | Ledger module: double entry, periods, statements                                                                                                                                                       | 12, 17             | Randomized posting tests always leave the trial balance at zero                                                                   |
| WP-19 | Stock module: movements, FIFO and average cost, locations                                                                                                                                              | 18                 | Stock value always equals the ledger’s inventory balance                                                                          |
| WP-20 | Billing and payments module: invoices, receipts, credit notes, recurring billing                                                                                                                       | 18                 | Every payment scenario reconciles to the ledger                                                                                   |
| WP-21 | People and payroll, approvals, documents modules                                                                                                                                                       | 13, 14, 17         | Payroll fixtures match hand-calculated Kenyan payslips                                                                            |
| WP-22 | Compliance and messaging: eTIMS (OSCU/VSCU), M-Pesa Daraja, WhatsApp and SMS                                                                                                                           | 14, 20             | Sandbox flows pass for invoice signing, STK Push and C2B reconciliation                                                           |
| WP-23 | Design system: tokens, components on [Radix Primitives](https://github.com/radix-ui/primitives) and [shadcn/ui](https://ui.shadcn.com/docs/about) (both MIT), using Twenty’s notes as visual reference | 01                 | Component tests and visual snapshots pass in light and dark themes                                                                |
| WP-24 | Web app: table, kanban, calendar and timeline views, forms, portals, command menu, layer-aware editors for views, rules, flows and workflows                                                           | 08, 11, 13, 16, 23 | End-to-end UI tests for each view and editor                                                                                      |
| WP-25 | Mobile offline: Expo, PowerSync, kernel and rules on device                                                                                                                                            | 11, 12, 19, 20, 23 | A day of offline sales syncs with zero conflicts and amounts matching the server                                                  |
| WP-26 | AI composer: interview, blueprint, change sets through the pipeline, schema matching, scenario-test generation                                                                                         | 06, 16, 24         | The composer builds a tested system from a description, and every change appears in the pipeline preview                          |
| WP-27 | Marketplace: publishing, review, our own billing, payouts                                                                                                                                              | 16                 | A third-party module goes from publish to install to payout in tests                                                              |
| WP-28 | Reporting: ClickHouse fed from the outbox, dashboards                                                                                                                                                  | 10                 | Dashboards match ledger totals                                                                                                    |
| WP-29 | Six starter templates                                                                                                                                                                                  | 18–22, 26          | Each template passes its full scenario suite                                                                                      |
| WP-30 | Eval harness for the 100 business descriptions, run nightly                                                                                                                                            | 26                 | At least 80 of 100 produce working, tested systems                                                                                |
| WP-31 | Hardening: load tests, backups, observability, external security review, launch criteria check                                                                                                         | all                | Every launch criterion in the go/no-go doc holds                                                                                  |

_Diagram: Build order: each band needs the bands above it (build order · 31 work packages in 6 bands)_

The highlighted packages, the layered metadata engine, the change pipeline and the AI composer, are what take the platform beyond Twenty, and they get the most human review. The Rust kernel (WP-12) and the design system (WP-23) depend only on the scaffold, so they can run alongside the engine work.

## Quality gates

**No merge without green CI. The agent may not weaken a test to make it pass.**

| Gate                    | Runs                                                                                                  | Blocks merge if                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Typecheck and lint      | Every commit                                                                                          | Any error                                                              |
| Module boundaries       | Every commit                                                                                          | An import breaks the dependency rules                                  |
| License allowlist       | Every commit                                                                                          | A dependency isn’t MIT, Apache-2.0, BSD, ISC or MPL-2.0                |
| Provenance check        | Every pull request                                                                                    | New code is suspiciously similar to Twenty’s source                    |
| Unit and property tests | Every commit                                                                                          | Any failure                                                            |
| Tenant isolation suite  | Every pull request                                                                                    | Any cross-tenant read or write succeeds                                |
| Ledger invariants       | Every pull request                                                                                    | Trial balance ≠ 0, or stock value ≠ inventory account                  |
| Cross-target parity     | Every pull request touching the kernel or rules                                                       | Node and WASM results differ                                           |
| Module round-trip       | Every pull request touching metadata or modules                                                       | Install, upgrade or uninstall leaves drift                             |
| End-to-end UI           | Every pull request touching the front end                                                             | Any failure                                                            |
| Reviewer agent          | Every pull request                                                                                    | Unresolved high-severity findings (security, isolation, spec mismatch) |
| AI evals                | Nightly                                                                                               | The score drops below the last accepted baseline                       |
| Human review            | ADRs, specs, reference notes, and pull requests touching money, permissions, isolation or the sandbox | Not approved                                                           |

Two rules matter most for a coding agent. First, it must prove features work end to end, not just in unit tests. Anthropic found agents tend to [miss that a feature fails end to end](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents) unless explicitly told to check. Second, it must keep scope to one package per session.

## AGENTS.md draft

**Put this file at the repo root. Every agent session reads it first.**

```markdown
# AGENTS.md

## Mission

Build an enterprise-grade platform where any business describes its processes and
gets a working, tested system assembled from pre-built blocks. Original code, our
own design. Businesses trust it with their money: correctness beats speed, always.
Target architecture: docs/architecture.md. Decisions: docs/adr/.

## How the system runs

- apps/api: NestJS (Fastify). Auth, tenant context (RLS), OpenFGA checks.
  GraphQL via GraphQL Yoga with a per-workspace schema generated from resolved
  metadata (cached by metadata version), plus REST and MCP at /mcp. Stateless.
- apps/worker: NestJS standalone context. Outbox relay, Restate service endpoints
  (workflows, agents, schedules), module event handlers (inbox). Stateless.
- apps/web: React SPA. apps/mobile: Expo + PowerSync (writes go through api).
  apps/admin: internal console.
- Infra: PostgreSQL, Redis, Restate, OpenFGA, PowerSync, ClickHouse, S3 storage.
- Write path: auth -> tenant context -> OpenFGA -> resolved metadata -> ZEN
  validate -> XState transition -> Rust kernel calc -> ONE transaction (record +
  audit + outbox) -> relay -> handlers/workflows (exactly once via inbox).
- Change path: change set -> change pipeline -> new metadata version -> cache
  invalidation event -> schema and UI refresh without deploy.
- NestJS is the shell only. domain/ and application/ folders never import NestJS.

## Repository structure

apps/ api, worker, web, mobile, admin (thin: wiring and config only)
libs/platform/ identity metadata layering change-pipeline tenancy data api-gen authz events
libs/runtime/ rules flows workflows wasm-host
libs/kernel/ kernel-rs (Rust -> Node addon + WASM), kernel-ts
libs/modules/ core-objects ledger stock billing payroll approvals documents etims mpesa messaging
libs/composer/ interview blueprint matching scenario-gen
libs/ui/ tokens components views editors
libs/sdk/ public module SDK and CLI
libs/shared/ types contracts utils test-kit
templates/ evals/ infra/ tools/generators/ docs/ specs/

Every lib: src/domain, src/application, src/infrastructure, src/index.ts (only
public API), tests/unit, tests/integration, README.md.
Create libs only with `pnpm nx g @platform/tools:lib`.
Dependency rules are enforced by @nx/enforce-module-boundaries:

- modules -> sdk, kernel, shared only. Never platform/runtime internals or other modules.
- platform/runtime -> platform/runtime public APIs, kernel, shared. Never modules, ui, composer.
- composer -> sdk, change-pipeline public API, shared. Never the database directly.
- ui -> shared only. kernel -> nothing. apps -> any public API, never other apps.

## Engineering standards (enterprise bar)

- Strict TypeScript: no `any`, no `!`, no unchecked casts. Validate every external
  input (API, webhook, file, AI output) with a schema at the boundary.
- Typed domain errors mapped to stable API error codes. Never swallow errors.
- Money in minor units or decimals, never floats. Store UTC, display tenant time zone.
- Optimistic locking on records. Serializable transactions for ledger and stock.
  Idempotency keys on external mutations and payment callbacks.
- Audit every change: actor (user, or agent on behalf of user), before, after.
- Security: OWASP ASVS L2. Secrets only from the vault. Rate limits everywhere.
- Versioned APIs and event schemas. Expand-then-contract migrations.
- Tests: unit (domain), integration (real Postgres), contract (between modules),
  property (invariants), e2e (UI), load. Every failure path has a test.
- WCAG 2.2 AA. English and Swahili. TSDoc on public APIs. README per lib.

## Users and AI can do the same things

- Every capability is a typed command used by UI, Weaver, agents, API and MCP alike.
- AI acts with the user's permissions (or the agent's assigned role). Never more.
- AI output is a change set the user can see and edit before applying.
- No AI-only features: every command needs a UI path and an AI/MCP tool (CI checks).

## AI and workflows (match Twenty's features and UX, write our own code)

- Triggers: record event, manual, schedule, webhook, module event.
- Actions: record ops, send email, HTTP request, code (JS compiled to Wasm),
  branches, iterator, AI agent, delay, form. Runs panel with step inputs/outputs.
- Workflows run on Restate and only orchestrate. Business rules never live in steps.
- AI chatbot with page context and an "Ask AI" permission. Agents get roles.
  Skills are reusable instructions. MCP at /mcp (OAuth or API key). Model choice
  per workspace through the model gateway.

## Start of every session

1. Read progress.md and work-packages.json.
2. Run `pnpm nx run-many -t typecheck lint test` and confirm green before changing anything.
3. Pick the first `todo` package whose dependencies are `done`.
4. No approved spec in specs/WP-NN.md? Write it, mark `blocked: spec review`, stop.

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
- Never copy code, names, comments or tests from Twenty or any AGPL/GPL project.

## Architecture rules (never break)

- Business logic lives in blocks, ZEN decision models, XState flows or Wasm at
  extension points. Never inside workflow steps.
- Every metadata change goes through the change pipeline.
- Components resolve by layer: platform -> modules (dependency order) -> tenant.
  Locked properties are never edited from a higher layer.
- Modules talk only through events (outbox) and released extension points.
- Tax, pricing and costing only through libs/kernel.
- Every query is tenant-scoped. RLS stays on. New tables need isolation tests.

## Never

- Add a dependency outside the license allowlist.
- Disable, skip or weaken a failing test to get green.
- Store secrets in code. Call real payment or tax APIs outside sandbox mode.
- Merge changes to money, permissions, isolation or the sandbox without human approval.

## Commands

- Dev stack: `docker compose -f infra/compose.yml up`
- Run apps: `pnpm nx serve api`, `pnpm nx serve worker`, `pnpm nx serve web`
- All gates: `pnpm nx run-many -t typecheck lint test e2e`
- Only what changed: `pnpm nx affected -t lint test`
- Isolation suite: `pnpm nx test tenancy --testPathPattern=isolation`
- Kernel parity: `pnpm nx test kernel-rs:parity`
- Evals: `pnpm nx run evals:run`
```

## Sources

- [Anthropic: effective harnesses for long-running agents](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents)
- [Claude Code best practices](https://code.claude.com/docs/en/best-practices?ref=t01.li)
- [Twenty architecture](https://www.mintlify.com/twentyhq/twenty/developers/architecture)
- [Twenty metadata engine source tour](https://pyshine.com/Twenty-Metadata-Engine-Source-Tour/)
- [Twenty GraphQL API overview](https://raw.githubusercontent.com/api-evangelist/twenty/refs/heads/main/graphql/twenty-graphql.md)
- [Twenty apps docs](https://docs.twenty.com/getting-started/core-concepts/apps)
- [Twenty workflows FAQ: run limits](https://docs.twenty.com/user-guide/workflows/how-tos/need-more-help/workflows-faq)
- [Twenty licensing: enterprise files (OpenApps)](https://openapps.pro/apps/twenty)
- [Twenty pricing teardown: AGPL implications](https://beton-marketing-site.vercel.app/blog/twenty-crm-pricing-teardown/)

* [Nx: enforce module boundaries](https://nx.dev/docs/features/enforce-module-boundaries)
* [Radix Primitives](https://github.com/radix-ui/primitives)
* [shadcn/ui: about and license](https://ui.shadcn.com/docs/about)

- [Twenty docs (full text): workflows, AI, MCP](https://docs.twenty.com/llms-full.txt)
- [Shopify: JavaScript in WebAssembly for Shopify Functions](https://shopify.engineering/javascript-in-webassembly-for-shopify-functions)
