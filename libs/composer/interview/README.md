# @ew/composer/interview

Weaver interview: asks the owner questions and proposes defaults.

- **Owner:** platform team
- **Tags:** scope:composer, type:lib

## What it does

Weaver, the AI composer, as commands (`composerCommands`): `composer.interview`, `draft` and
`revise` (the model, through the AI gateway, with versioned prompts) and `preview` and `apply`
(compile, pipeline check, in-memory scenario tests, apply as an AI change). The apps register them
with `createPlatform({ commands })`.

See ADR 0016.

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
