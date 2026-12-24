# ADR 0022: Reports as metadata, calculated live from grouped totals

Status: Accepted by the agent under the owner's standing decision of 2026-12-24; listed under
"Needs human approval" (data layer, money path).

## Context

The accounting module needs a trial balance, a profit and loss statement and a balance sheet. Any
business needs reports of the same shape: totals of records over a period, grouped, signed and
added into totals (sales by region, hours by project). WP-28 plans analytics from the outbox; a
statement must instead be exact and current the moment an entry is posted, and must never show a
figure from a record the reader may not open.

## Decision

- **Grouped totals** (`RecordRepository.groups`, command `records.groups`): one SQL statement over
  an object joined one level through its relations ("entry.status", "account.type"), filtered,
  grouped by up to three fields, summing number and money fields exactly. The caller's read scope
  applies to the object and to every related object a filter or grouping goes through (a row whose
  related record is not readable drops out). Money in several currencies in one group is refused.
- **Report component** (`report:<ns>.<name>`): the records it totals, the date that places them in
  a period, a range or as-of period, shared filters, named sums and the value (sums added and
  subtracted), up to six columns (the value, the value split by sign into two columns, a raw sum;
  current or previous period), and rows: sections (filtered, optionally one line per value of a
  field, with a sign), totals of other rows with signs, and headings. Rows merge by id, so a
  workspace can change one row of a module's report. The pipeline checks every path, sum, column
  and total, and refuses totals that depend on themselves.
- **Runner** (`reports.run`): one grouped query per section and period, then signs and totals in
  exact decimal text arithmetic. It holds no business rule.
- Reports appear in the sidebar and open at `/r/<id>`, with period presets kept in the address,
  account lines that open their records, and CSV download.
- **Workflows read grouped totals too** (added with the year-end close): a `recordGroups` step runs
  `records.groups` as the person who started the run and gives later steps a typed list (group
  values named with `as`, sums, `count`). The pipeline checks every path and sum and types the list,
  so formulas over it are checked like any other. It never acts on part of a list: if there are more
  groups than its limit (at most 100, like any list a workflow walks), the run fails before any
  later step. Imports name related records by their title or a unique field, within what the person
  can read, so a file from another system can say "4000" or "Sales" instead of a record id.

## Consequences

- Statements are always current and exact; their cost is a handful of grouped queries, bounded by
  the number of rows in the report, not by the number of records.
- Very large ledgers will want summary tables or the outbox analytics of WP-28; the report
  definition stays the same.
