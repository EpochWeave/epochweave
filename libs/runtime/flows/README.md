# @ew/runtime/flows

The stages a record goes through and the rules that hold when it is saved or moved on. Both are data; the logic engine evaluates them.

## Pieces

- `domain/flow.ts`: reads a flow, and says which moves leave a stage.
- `application/record-rules.ts`: `RecordRules` for one workspace version: new records start in
  the initial state, status fields change only by transition, transitions check roles, guards and
  `on: "transition"` validation models; `on: "save"` models run on create and update. All failed
  checks are reported. The app wires it into the record commands (`RecordRulesPort`).

Design: [ADR 0011](../../../docs/adr/0011-status-flows.md).
