# 0060. Sharing work out, and trying a workflow without doing it

Date: 2026-12-30. Status: accepted, pending human review (WP-65). Extends ADR 0008 and ADR 0041.

## Context

A workflow could name one person or a role, but could not spread work over a team. And the only way to see whether a workflow was
right was to publish it and let it run on real records.

## Decision

**Sharing out.** A `share` step picks one: among the members with a role, or among records found by an earlier step. It is picked in
turn, by who has the fewest of some records (with filters, such as only those not finished), or by chance. The step only says who it
is; later steps assign, notify or create with it, so it serves any object.

- In turn goes on from the last pick of the same step of the same workflow. The pick is kept in the run's journal and taken under a
  lock, so two runs at once do not get the same one, and a run that is tried again keeps its pick.
- Counting reads what the person the run acts for may read, like "Find records". Where that person sees only their own records, the
  count is of those.

**Trying.** `workflows.try` goes through a workflow as it is written, published or not, with the same execution as a real run and
other hands: records are read with the rights of whoever tries it, and what would be saved is kept in memory, where later steps read
it back. Approvals count as given, forms as answered with examples, waits as over. Nothing is saved, sent, asked or counted as a
turn, and no run is left behind. Code runs, as its sandbox reaches nothing. It needs `manageMetadata`, like publishing.

## Consequences

- A try cannot show what only saving would: totals and other worked-out fields of records it would make stay empty, and a check of the
  Builder or a rule of an app may still refuse the real save. Required fields, stage moves and rights to create are checked.
- As in the steps of a run (ADR 0055), a try shows fields that a role hides, to people who may build workflows.
- What an outside service would answer is not known, so later steps see no data from it.
- Lists of records can be sorted by `createdAt`, which a try uses to take the latest one.
