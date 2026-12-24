# ADR 0020: Product modules in the repository, built as real modules

Status: Accepted. Decided by the owner on 2026-12-24.

## Context

AGENTS.md said product modules are marketplace packages and must not be built here; modules in
`modules/` were test fixtures only. The owner changed this: product modules may live in this
repository, provided each is built exactly as any module is built, installed and connected, so that
building one proves the module system. The first is Accounting, built in depth
([spec](../specs/accounting.md)).

## Decision

- A product module lives in `modules/<key>/` and is a normal module package: `src/module.ts`
  default-exports `defineModule({ manifest, layer, server? })`. It imports only `@ew/sdk`,
  `@ew/contracts/*` and `@ew/shared/*` (lint-enforced, as for fixtures). Nothing imports it.
- It is created with the module generator (`pnpm nx g @ew/tools:module`), installed per workspace
  through the change pipeline (`installModule`, from the Modules page or a change set) and loaded
  from the registry at runtime. Tests go through the install path (`@ew/sdk/testing` and the live
  server), never by importing its source from elsewhere.
- Its business rules are data: objects, fields, flows, models, workflows, layouts, navigation and
  reports. When it needs something the platform lacks, the platform gains a generic block with its
  own spec, tests and ADR. The engine and platform never learn the module's concepts.
- Each product module has a spec with the research behind it, and is listed under "Needs human
  approval" when it touches money, permissions or isolation.
- Fixture modules keep the `fixture-` prefix and stay test-only.

## Consequences

- The module system is exercised by a real product, which shows gaps early (installing from the
  app, numbering, immutable records, reports).
- A product module here is still a package that could move to the marketplace unchanged.
