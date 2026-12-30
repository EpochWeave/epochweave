# 0061. Indexes for the order of lists, and saving many records at once

Date: 2026-12-30. Status: accepted, pending human review (WP-67). Extends ADR 0021, ADR 0048 and ADR 0049.

## Context

Measured with 200,000 records in one object: opening a list sorted the whole table (146 ms alone, 2.7 s with twenty people at once), as
only links and unique fields had an index. Changing 100 records asked the database 1,603 times, as each went through the command for
one record.

## Decision

**Indexes follow from metadata, as columns do.** Every record table has one on `(created_at, id)`, the order each list ends in. A date
or date-time field has two, one for each direction, as empty values come last in both. A person or a stage has one like a link's.
They are partial, on records that are not deleted. Migration `0012_list_orders` gives the first two kinds to tables that exist; the
others come with the next change of a workspace's setup.

**Bulk commands check all, then save together.** Records, rights and linked records are read for all at once, and the rules run on
each. What passes is saved by `RecordRepository.saveMany` or `removeMany` in one transaction with its history, events, totals and
capacity checks. What the checks refuse is told and does not hold back the others.

- When the save itself refuses, nothing was saved, and the records go one by one as before, which tells which one it was.
- They also go one by one when saving one can change what the rules say of the next: rules that count records of the same kind, read
  records that sum them, or belong to an extension. A file field does too.
- During a bulk command the workspace's setup is read once.

## Consequences

- With the same data: a list 8 ms, twenty at once 110 ms, 100 records changed with 9 statements in about 0.3 s.
- A save writes more indexes; creating a record took as long as before in the same measurement.
- Lists sorted by text, a number or the name of a linked record still sort the table, and search still reads it. A text can be longer
  than an index takes, so these need a decision of their own.
- Rules that sum other records still ask once for each record. Imports still write row by row.
- The migration locks a table against writes while it builds its indexes: seconds for hundreds of thousands of records.
- The schema service must be deployed before or with the API: an older one refuses the new `lookup` mark of a column.
