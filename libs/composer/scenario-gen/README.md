# @ew/composer/scenario-gen

Generates scenario tests from blueprint scenarios.

- **Owner:** platform team
- **Tags:** scope:composer, type:lib

## What it does

`compileScenarios` turns the blueprint's examples into scenario tests with keys;
`generatedScenarios` adds tests that follow from the design: create with required fields, each
required field enforced, every state of a status flow reachable.

See ADR 0016.

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
