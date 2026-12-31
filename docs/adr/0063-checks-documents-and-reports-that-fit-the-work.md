# 0063. Checks that depend, documents with several tables, reports for some roles, and copied values for old records

Date: 2026-12-31. Status: accepted, pending human review (WP-69). Extends ADR 0048, ADR 0050 and ADR 0057.

## Context

Setting up a client through the screens stopped at the same kind of place again and again: a rule that holds only sometimes, a paper that
lists more than one kind of thing, a report that is not for everyone, and a field that is added when there are records already. Each has
to be a setting that any workspace can use.

## Decision

**A check can have conditions.** "The reference is filled in, only when it was paid by card." A check has up to five conditions, each a
comparison like the check itself, and all must hold before it asks anything. It is written as an ordinary formula in the model, and read
back from it, so there is one form of the rule and the engine is as it was. A condition on an empty field does not hold.

**A document has up to five tables.** Its first is `lines`, as before, and `moreLines` has the others, each with its object, link, columns
and heading. With more than one, each has a heading and one without rows is left out. The document block of a record page does the same
(`tables`). Any records that link to the document's can be a table, so payments can be listed too.

**A report and a shared dashboard can be kept to roles.** With `roles`, only those roles find or run it, over every way in: lists, the
sidebar, the API, the assistant and blocks pinned to a dashboard, which are left out for others and said to be. Whoever manages metadata
always opens it, as they could take the roles off. It answers "not found" to others.

**Existing records take a copied value too.** When a field starts to be copied from a linked record, or from another field of it, records
that have it empty are filled as their next save would do it (ADR 0050), by the job that works out calculations (ADR 0048).

## Consequences

- `roles` hides the report, not its figures: someone who may read the records can make the same sums. Figures are kept from a role by hiding
  their fields.
- The copied value is the one the linked record has now, which may differ from what it had when the older record was made.
- A copy is a field of its own. When its source is hidden from a role, the copy must be hidden from it too.
- A field with a typed value is never replaced.
