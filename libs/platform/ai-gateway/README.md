# @ew/platform/ai-gateway

Model-agnostic AI gateway. Providers are configured per workspace; deterministic fake for tests.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib, expose:composer

## What it does

The only way the platform calls a model (ADR 0008, 0016). Workspace settings name the provider
(`anthropic`, or `openai` for any OpenAI-compatible API), the model and the connection holding the
key. `AiGateway.generate` asks for an answer matching a zod schema, validates it and retries with
the reasons at most twice, and logs each call's tokens; an optional monthly budget stops calls.
`scriptedModel` answers in tests.

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
