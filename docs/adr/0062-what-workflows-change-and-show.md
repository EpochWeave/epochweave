# 0062. What workflows change while you work, and what their runs show

Date: 2026-12-30. Status: accepted, pending human review (WP-68). Extends ADR 0041 and ADR 0055.

## Context

Two things came up where a workflow and a person work on the same record.

- A change names the version it was made from, and is refused when the record has another. A workflow that fills in a field of a new
  record gives it a second version within a second or two, so the first thing its maker did next was refused.
- The steps of a workflow see every field (ADR 0055), and a run keeps what they read and wrote. People see the runs they set off. Someone
  whose role hides a field could read it there.

## Decision

**A change goes on top of what workflows filled in.** `records.update` and `records.transition` take a version that is behind when each
change since was made by a workflow, and only gave a value to fields that were empty and that the change does not touch. Rules and rights
are checked on the record as it is now. Anything else is refused as before: a person changed the record, or a workflow replaced a value,
as someone may be deciding by it.

**Runs keep to what their reader sees.** For someone whose role hides any field, and who does not build the workspace, a run says how each
step went, without what it read and wrote. The record that started it has the fields they see. The answer is marked `withheld`, and the
screen says why.

## Consequences

- A step's input and output are left out whole: a value in them can come from any field, through a formula or a found record.
- Whoever manages metadata sees all of a run, as they can already build a workflow that shows it.
- What a notice, a task or an email says is chosen by whoever built the workflow, and is not looked through.
- A version that is behind costs one more question. Deleting a record still needs its latest version.
