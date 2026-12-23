# @ew/composer/matching

AI schema matching: merge, link or keep separate.

- **Owner:** platform team
- **Tags:** scope:composer, type:lib

## What it does

`suggestMatches`: for each blueprint object, existing objects it may duplicate and a suggestion to
reuse one (only missing fields are added) or create a new one. Deterministic: names and field
names, no model.

See ADR 0016.

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
