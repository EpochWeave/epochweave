# ADR 0021: Locked states, sequence numbers and guards checked under lock

Status: Accepted by the agent under the owner's standing decision of 2026-12-24; listed under
"Needs human approval" (data layer, money path).

## Context

A ledger, and many other businesses, need records that cannot change once they reach a state (a
posted entry, a paid invoice, an issued receipt), numbers without gaps given at that moment, and a
guarantee that the check made when moving a record ("debits equal credits") still holds when the
move is saved. The platform had flows, guards and calculated fields, but no locks, no numbering,
and guards read other records in separate transactions before the move was written, so a line
saved in between could slip past the check. Spec: [accounting](../specs/accounting.md) section 5.

## Decision

**Locked states.** A flow state may say `lock: true`. While a record is in it:

- people and agents cannot change its fields, except fields marked `editableWhenLocked`, and
  cannot delete it; only transitions move it on;
- records that are part of it (a relation field with `parent: true`) cannot be created, changed,
  moved to or from it, or deleted;
- the platform's own recalculations still run (they only follow from rules).

A line write takes a share lock on its parent row in its own transaction and refuses when the
parent is in a locked state. A transition holds the record's row lock, so a line write and a
transition on the same parent are serialised.

**Guards checked under lock.** A transition decides as before (for the message and the menu),
then, inside the transaction that holds the record's row lock, loads the guard's aggregates again
on the same connection and checks the guard again before writing. Under read committed each
statement sees everything committed before the lock was granted, so a line saved concurrently is
either counted or refused.

**Sequences.** A text field may have `sequence: { pattern, on, date? }`. The pattern is text with
tokens: `{YYYY}`, `{YY}`, `{MM}` (from the `date` field, or today in the workspace time zone),
`{<field>}` (another field's value) and one number run `{#}` to `{##########}` (minimum digits).
`on` is `create` or a state of a flow on the object: the number is given when the record is
created or first enters that state. Counters live in `ew.sequences`, one per tenant, field and
prefix (the pattern rendered without its number), so numbering restarts per year or per journal
when the pattern says so. The counter row is incremented in the same transaction as the write and
stays locked until commit, so a rollback leaves no gap and two writers never get the same number.
A sequence field is read-only to people and agents and is never given again.

## Consequences

- Posted documents are immutable by data, not by code in a module.
- Transitions with guards over many records do the aggregates twice; they are bounded queries.
- Numbering serialises writers that share a prefix (one journal and year); acceptable for document
  numbering, not meant for high-rate event ids.
