# Architecture

How the parts of EpochWeave fit together. Why they are this way: [adr/](adr/README.md). Rules for writing code:
[AGENTS.md](../AGENTS.md).

## Layers of the codebase

```
apps/ (api, worker, schema, web, admin, admin-api)   thin shells: wiring and config
  │
  ├── libs/composer   AI composer (interview, blueprint, matching, scenario tests)
  ├── libs/ui         design system and views (React)
  ├── libs/platform   identity, metadata, layering, change pipeline, tenancy, data, api-gen,
  │                   authz, events, commands, ai-gateway
  ├── libs/runtime    flows, workflows (durable, on Postgres), wasm-host, server (composition), module-host (installs and
  │                   runs modules)
  ├── libs/kernel     logic engine: Rust -> one WebAssembly build; @ew/kernel loads it
  ├── libs/sdk        public module SDK; @ew/sdk/testing installs modules for tests
  └── libs/shared     platform schemas (contracts), utils (Money, errors, ids)

modules/      installable modules (accounting, equipment hire) and the ones only tests use
interfaces/   pages with a look of their own, matched to each client's fields
```

Dependency rules are tags checked by ESLint (`eslint.config.mjs`); see AGENTS.md.

## Where logic lives (ADR 0009)

```
 module ships a model ─► marketplace extensions patch elements ─► tenant patches elements
                                   (layering: merge by element id)
                                              │
                                              ▼
              effective calculation model (inputs, values, tables, dated parameters,
              functions, checks, examples) ── data, versioned by the change pipeline
                                              │
                                              ▼
              logic engine (Rust -> WebAssembly): type-checks, evaluates exactly,
              explains every value, enforces limits. Knows no business concept.
```

## Module installation (ADR 0003)

```
workspace asks for ["fixture-calc-extension"]
  -> ModuleSource.available()             registry: modules/ in dev, signed marketplace in prod
  -> planInstall                          requires + semver; system modules first; dependencies first
  -> load + validateModule                again at install time; partner tier: no server code
  -> layers: platform, module:fixture-calc, module:fixture-calc-extension, tenant
  -> resolveLayers -> ModuleContext {models}
  -> server(ctx) per official module       maps inputs and outputs; the logic is in models
```

## What happens when a record is saved

auth -> tenant context (RLS) -> OpenFGA check -> resolved metadata -> validation models -> status
flow transition -> calculation models -> one transaction (record + audit + outbox) -> relay ->
handlers and workflows (exactly once via inbox).

## What happens when the set-up is changed

change set -> change pipeline (static checks, plan, sandbox) -> new metadata version -> cache
invalidation event -> GraphQL/REST/MCP schema and UI refresh without deploy.

## The processes

| Process             | What it does                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| `apps/api`          | Answers the web app and other systems. Keeps nothing in memory that another copy would miss               |
| `apps/worker`       | Delivers events, runs workflows and schedules, sends reminders, works out figures again in the background |
| `apps/schema`       | The only one that may make or change tables ([ADR 0052](adr/0052-one-owner-of-the-tables.md))             |
| `apps/admin-api`    | The staff console's own API, apart from the customers' one                                                |
| `apps/web`, `admin` | Static files: the customers' app and the staff console                                                    |

They share PostgreSQL, which holds everything including the queue of events and workflow runs, OpenFGA for permissions, and
S3-compatible storage for files.
