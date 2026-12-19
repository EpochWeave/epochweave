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
  ├── libs/runtime    rules (ZEN), flows (XState), workflows (Restate), wasm-host (Extism),
  │                   module-host (installs and runs modules)
  ├── libs/kernel     Rust building blocks -> Node addon + WASM; @ew/kernel loads them
  ├── libs/sdk        public module SDK; @ew/sdk/testing installs modules for tests
  ├── libs/contracts  types shared between modules and the platform, one package per contract
  └── libs/shared     platform schemas (contracts), utils (Money, errors, ids)

modules/   installable packages, loaded at runtime from the module registry (never imported)
```

Dependency rules are tags checked by ESLint (`eslint.config.mjs`); see AGENTS.md.

## Where logic lives (ADR 0006)

```
 tenant rules ─┐   rule packs (payroll-ke) ─┐   module rules ─┐
               ▼                            ▼                 ▼
        ZEN decision models in metadata (effective-dated, change pipeline)
                               │ parameters
                               ▼
 module code (official tier): the order of a calculation ──► kernel building blocks (Rust)
                               │
                               └── Wasm at released extension points (partner custom code)
```

## Module installation (ADR 0003)

```
workspace asks for ["payroll-ke"]
  -> ModuleSource.available()             registry: modules/ in dev, signed marketplace in prod
  -> planInstall                          requires + semver; system modules first; dependencies first
  -> load + validateModule                again at install time; partner tier: no server code
  -> layers: platform, module:payroll, module:payroll-ke, tenant
  -> resolveLayers -> ModuleContext {kernel, rules}
  -> server(ctx) per official module       services typed by @ew/contracts/*
```

## Write path (target)
auth -> tenant context (RLS) -> OpenFGA check -> resolved metadata -> ZEN validation -> XState
transition -> kernel calculation -> one transaction (record + audit + outbox) -> relay ->
handlers and workflows (exactly once via inbox).

## Change path (target)
change set -> change pipeline (static checks, plan, sandbox) -> new metadata version -> cache
invalidation event -> GraphQL/REST/MCP schema and UI refresh without deploy.

## Offline (target)
The web and mobile apps run the same kernel (WASM) and the same rules (our ZEN WASM build) as the
server; PowerSync syncs records, writes go through the API.

## Status
What exists today and what is next: [progress.md](../progress.md).
