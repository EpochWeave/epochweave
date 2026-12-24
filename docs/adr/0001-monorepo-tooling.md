# 0001. Monorepo: pnpm + Nx, TypeScript 6, ESM

Status: Accepted, approved by the owner on 2026-12-24. Date: 2026-12-20.

## Context

The plan asks for one repository with enforced dependency rules between platform, runtime, kernel,
SDK, modules, composer and UI, run by AI agents in many short sessions.

## Decision

- pnpm 10 workspace with a single root package.json (Nx "integrated" style); Nx 24 for task
  orchestration, caching and `@nx/enforce-module-boundaries` with scope tags.
- TypeScript 6.0 (not 7: typescript-eslint supports < 6.1), ESM, `moduleResolution: bundler`,
  `strict` plus `noUncheckedIndexedAccess`. `exactOptionalPropertyTypes` is off for now;
  turning it on is a separate change.
- Path aliases `@ew/<scope>/<name>` for libraries only. Modules get no aliases (ADR 0003).
- Vitest 5 with native tsconfig path resolution; fast-check for properties; ESLint 10 flat config
  with `strictTypeChecked`.
- Every library is generated (`tools/generators`, or `tools/scripts/new-lib.mjs`) with the same
  layout: src/domain, src/application, src/infrastructure, src/index.ts, tests/unit,
  tests/integration, README.md.

## Consequences

- No per-library package.json or build step during development; apps bundle what they use.
- Boundary violations fail lint, so agents cannot quietly couple layers.
- Upgrading to TypeScript 7 waits for typescript-eslint.
