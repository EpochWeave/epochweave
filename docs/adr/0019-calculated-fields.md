# ADR 0019: Calculated fields from calculation models on save

Status: Accepted by the agent under the owner's standing decision of 2026-12-24; listed under
"Needs human approval" because it is on the money path.

## Context

Documents and tills need values that follow from others: a line amount from quantity and price, an
invoice total from its lines. Calculation models could only be run on request, and validation
models could only check values. Computing them in the browser would put business methods in code,
which the architecture forbids.

## Decision

- A model with `purpose: calculation`, `on: save` and an `object` runs on every create and update
  of that object's records, after the status flow sets the initial state and before the save rules.
  Each output whose name is a field of the object sets that field. Outputs that are not fields are
  ignored. Values cross the engine boundary in its JSON conventions, so money keeps its currency and
  stays exact.
- Its aggregates (count and sum over records that link to this one) use the same loader as
  validation models, so a parent can total its lines.
- A field filled by a calculation model is read-only for people and agents: a typed value is
  replaced by the calculated one.
- When a record whose relation field is marked `parent: true` is created, changed or deleted, and
  the parent object has calculation models on save, the parent is recalculated and saved right
  after the line is committed (its aggregates must see the line), with its own audit entry and
  event. One level only, no cascades. A version conflict (someone saved the parent meanwhile) is
  retried up to three times. Because the total is always derived from the committed lines, the
  next change to the document or any of its lines corrects it if that save ever fails.
- A model that fails (an engine error or a failed check) fails the save with the engine's message.

## Consequences

- Totals are stored, so lists, views, filters and reports see them without recomputing.
- A parent with very many lines is recalculated on every line change; acceptable for documents
  (hundreds of lines). Bulk imports should come later with a deferred recalculation.
