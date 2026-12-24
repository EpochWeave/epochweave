# Architecture

Target architecture of the EpochWeave platform. Decisions and their reasons: [adr/](adr/README.md).
Standing rules for agents: [AGENTS.md](../AGENTS.md). Product: the two documents in this folder.

## Layers of the codebase

```
apps/ (api, worker, web, admin, mobile)          thin shells: wiring and config
  │
  ├── libs/composer   AI composer (interview, blueprint, matching, scenario tests)
  ├── libs/ui         design system and views (React)
  ├── libs/platform   identity, metadata, layering, change pipeline, tenancy, data, api-gen,
  │                   authz, events, commands, ai-gateway
  ├── libs/runtime    flows, workflows (durable, on Postgres), wasm-host, server (composition), module-host (installs and
  │                   runs modules)
  ├── libs/kernel     logic engine: Rust -> one WebAssembly build; @ew/kernel loads it
  ├── libs/sdk        public module SDK; @ew/sdk/testing installs modules for tests
  ├── libs/contracts  types shared between modules and the platform (when a contract exists)
  └── libs/shared     platform schemas (contracts), utils (Money, errors, ids)

modules/   dev registry: test-fixture modules only. Product modules are marketplace packages.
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

## Write path (target)

auth -> tenant context (RLS) -> OpenFGA check -> resolved metadata -> validation models -> status
flow transition -> calculation models -> one transaction (record + audit + outbox) -> relay ->
handlers and workflows (exactly once via inbox).

## Change path (target)

change set -> change pipeline (static checks, plan, sandbox) -> new metadata version -> cache
invalidation event -> GraphQL/REST/MCP schema and UI refresh without deploy.

## Offline (target)

The web and mobile apps run the same engine file (WebAssembly) and the same models as the server; PowerSync syncs records, writes go through the API.

## Status

What exists today and what is next: [progress.md](../progress.md).
