# 0059. Workflow formulas read the records a link leads to

Date: 2026-12-30. Status: accepted, pending human review (WP-64). Extends ADR 0008 and ADR 0050.

## Context

A link holds the id of a record. A workflow about a job could not use the phone number of its customer without a step that looks
the customer up first, which nobody finds without being told.

## Decision

`record.customer.phone` reads the phone of the customer the record links to, in every formula of a workflow: the trigger's
condition, the values of steps and the conditions of paths. It goes on for up to three links, and works for the outputs of steps and
for the items of a repeat over found records. `record.customer` alone stays the id.

The logic engine does not change. The formula is rewritten before it is checked and before it is worked out, in one function used by
both (`linkedReads`): each linked record becomes a variable of its own, read when the formula is.

A record is read as the person the run acts for. One that is gone, or that they may not see, reads as empty, as a copied field does
(ADR 0050).

## Consequences

- The value is that of the moment the step runs, not of when the workflow started.
- What a person may not see cannot reach a message through a workflow of theirs; it is missing there, without an error.
- The items of a function (`MAP(jobs, j => j.customer.phone)`) are not followed; a repeat is.
