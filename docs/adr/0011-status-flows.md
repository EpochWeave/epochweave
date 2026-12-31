# 0011. Status flows run on our interpreter; the format stays XState-compatible

Date: 2026-12-23. Status: accepted.

## Context

The first plan was to store flows in the format of a state machine library (XState). A status flow in EpochWeave is a single-level state machine on
one record field: states, named transitions, a guard per transition, roles allowed to make it.
The interesting parts (guards as validation models run by the logic engine, permission checks,
optimistic locking, audit and events in the record's transaction) live outside any statechart
library. XState's runtime (actors, nested and parallel states, delayed events) would sit unused
on the request path, and an in-memory actor does not survive between requests anyway: the state
is the record's field.

## Decision

1. **The format is a subset of an XState machine config** (`initial`, `states`, `on`, `target`,
   `guard`, `type: "final"`), plus EpochWeave fields (`object`, `field`, `roles`, labels).
   `toXStateConfig(flow)` produces a config XState tools can draw and simulate.
2. **The platform runs flows itself** (`@ew/runtime/flows`, about 200 lines): no XState dependency.
3. **The state lives in a field of type `status`**, named by the flow. One flow per field. New
   records start in the initial state; the field changes only through `records.transition`.
4. **A transition is allowed when** the caller may edit the record, holds one of its `roles` (if
   listed; an agent and its person both), the guard model's checks hold, and the object's
   validation models with `on: "transition"` hold, all evaluated on the record as it will be. A
   model that is the guard of a transition is checked for the transitions that name it only.
   Validation models with `on: "save"` run on create and update. Every failed check is reported
   (the engine's `allChecks` option), not only the first.
5. **A transition is a versioned write** with audit and a `record.transitioned` event in the same
   transaction; workflows react to that event.
6. The change pipeline rejects broken flows (unknown field or state, non-status field, final states
   with exits, guards that are not validation models of the object, two flows on one field) and
   warns about unreachable states. Models that run on records must read fields with matching types.

## Consequences

- Nested or parallel states are out of scope for status flows; workflows cover multi-step
  processes.
- Moving to the XState runtime later stays possible because the stored format already fits it.
