# @ew/runtime/flows

Status flows: statecharts stored as data (XState-compatible), guards and save rules from validation
models run by the logic engine, role-limited transitions.

- **Owner:** platform team
- **Tags:** scope:runtime, type:lib

## Pieces

- `domain/flow.ts`: `compileFlow`, `transitionsFrom`, `toXStateConfig` (draw a flow with XState tools).
- `application/record-rules.ts`: `RecordRules` for one workspace version: new records start in
  the initial state, status fields change only by transition, transitions check roles, guards and
  `on: "transition"` validation models; `on: "save"` models run on create and update. All failed
  checks are reported. The app wires it into the record commands (`RecordRulesPort`).

Design: [ADR 0011](../../../docs/adr/0011-status-flows.md).
