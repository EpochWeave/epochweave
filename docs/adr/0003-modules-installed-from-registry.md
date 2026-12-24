# 0003. Modules are installed at runtime from a registry

Status: Accepted, approved by the owner on 2026-12-24. Date: 2026-12-20.

## Context

The first layout put business modules (ledger, payroll, ...) under libs/modules with path aliases,
so they were compiled into the platform. That makes every workspace carry every module, lets
platform code import module internals, and means official modules never exercise the install path
that partner modules use. The product promise is a marketplace of modules a workspace installs.

## Decision

- Five kinds of building block: platform (libs/platform, libs/runtime, libs/kernel: not modules);
  system modules (core-objects: always installed, locked); official first-party modules (signed,
  reviewed, may ship trusted TypeScript server code); partner/community modules (metadata, rules
  and flows plus Wasm at released extension points, no server code); patterns/templates (no code).
- Modules live in top-level `modules/<key>/`, each a versioned package whose `src/module.ts`
  default-exports `defineModule({ manifest, layer, server? })`.
- No path aliases for modules. Nothing imports from `modules/` (lint rule) except that module's own
  tests. The module host (@ew/runtime/module-host) loads each workspace's installed modules at
  runtime from a `ModuleSource`: `DirectoryModuleSource(modules/)` in development, the signed
  marketplace registry in production.
- Install: `planInstall` resolves `requires` with semver ranges (newest version meeting every
  range, system modules always included, dependencies first, cycles refused); each package is
  validated again at install time (manifest, every entry, namespace rules, no server code for
  partner tier); layers stack platform -> modules -> tenant.
- Types shared between modules go through contract packages in libs/contracts (`@ew/contracts/payroll`).
- Official modules are tested through the real install path: `createTestWorkspace` from
  `@ew/sdk/testing`.

## Consequences

- Module tests are slower than unit tests of imported code, but they test what ships.
- The development registry loads TypeScript sources through Vite/tsx. Production needs a packaging
  step (bundle, sign, publish), delivered with WP-16/WP-27.
- Upgrade and uninstall flows (three-way merge is in @ew/platform/layering) still need wiring into
  the host with persisted workspace state (WP-16, after WP-06/WP-07).
