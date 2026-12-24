# ADR 0023: Parts that stay open, rules one relation away, recalculation and relative report dates

Status: Accepted by the agent under the owner's standing decision of 2026-12-24; listed under
"Needs human approval" (data layer, money path).

## Context

Receivables and payables ([accounting spec](../specs/accounting.md), phase B) need an issued,
locked invoice to show how much of it has been paid by posted payments, without unlocking it, and
an aging report by days past due. Four generic gaps stood in the way.

## Decision

- **`lockWithParent: false`** on a relation marked `parent`: the record counts in its parent's
  totals (and recalculates it when it changes) but is not frozen when the parent is locked. A
  payment's allocation to an issued invoice is part of the payment (locked with it) and counts on
  the invoice (which stays locked).
- **Aggregates one relation away**: a model aggregate may filter on `relation.field`
  ("payment.status"). It is loaded with the grouped query of ADR 0022, on the write's connection
  when a guard is checked under lock.
- **`records.recalculate`**: recompute a record's calculated fields from its rules now, also when it
  is locked, because only derived values change. Needs edit rights on the record. A workflow calls
  it after posting a payment, so the invoices it pays show their new balance.
- **Records by id**: list and find filters accept `id` (compared as text, so a malformed id matches
  nothing), so a workflow can read back the record it just changed.
- **Relative report dates**: a report filter value `{ "days": -30 }` is thirty days before the date
  the report is run for (aging buckets by days past due).

## Consequences

- An invoice's amount paid is derived from posted payments only, and never typed.
- Recalculation of a locked record is limited to calculated fields; everything else stays frozen.
