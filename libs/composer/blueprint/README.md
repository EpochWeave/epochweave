# @ew/composer/blueprint

Plain-language blueprint and its compilation into change sets.

- **Owner:** platform team
- **Tags:** scope:composer, type:lib

## What it does

A business system described in people's words (objects, fields, status flows, scenarios) and
`compileBlueprint`, which turns it into a change set with plain code and reports problems instead of
guessing.

See ADR 0016.

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
