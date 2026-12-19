# @ew/platform/ai-gateway

Model-agnostic AI gateway. Providers are configured per workspace; deterministic fake for tests.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib, expose:composer

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
