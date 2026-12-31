# Calculated fields made in the Builder

Decision: [ADR 0048](../adr/0048-calculations-without-code.md).

In the Builder, a person adds a field that is worked out: a line's total, a document's total, what a
customer still owes. The existing logic engine does the arithmetic; there is no second one.

## A calculated field

It is a normal field plus a calculation model of its object, saved together through the change
pipeline. The editor asks for:

| Part                  | What it is                                                                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Label                 | The field's name                                                                                                                               |
| Formula               | Fields by name, fields of the record it is part of (`order.days`), numbers, `+ - * /`, comparisons, and functions such as `IF`, `ROUND`, `MAX` |
| Sums and counts       | Of records that link to this one: how many, or one amount added up; only in some stages if asked                                               |
| When a field is empty | Leave the result empty (the usual), or count an empty amount or number as 0. An empty date always leaves it empty                              |
| Two decimals          | On unless turned off, for amounts and numbers                                                                                                  |

Whether the result is an amount, a number, text, a date or yes/no follows from the formula. A sum or
count over no records is 0.

## While writing

- Fields, sums and functions are offered to insert, by their labels.
- Problems are said in plain words, where they are: a field that does not exist (with the one that was
  probably meant), money added to a number, a missing bracket.
- The result is shown for a real record, with the values it used, before anything is saved.
- `ROUND(x, 2)` rounds to a multiple of 2 in this engine. The editor says so and offers `0.01`.

## When it is worked out

- When the record is saved, in the same write.
- When a field it reads of the record it is part of changes: extending a hire changes each of its lines ([ADR 0067](../adr/0067-ai-that-proves-what-it-builds.md)).
- When a record it sums is made, changed, moved to another stage, deleted or restored. If that changes
  its result, whatever sums _it_ follows too: a line changes its invoice, which changes the customer.
- When the calculation is added or changed, for all existing records, by the worker (below).

Calculated fields of one record are worked out in the order they need each other.

A save and all totals that follow from it are one transaction: they are all stored, or none is. Totals
are worked out in a fixed order, lines before documents before customers, each once, under a row lock.
If the database still ends a deadlock by undoing a save, the save is run again, three times at most. An
import works out every record its rows link to, once.

## Circles

A calculation that ends up needing itself, in one record or across objects, is refused by the change
pipeline: "Balance needs Total of Orders, which needs Balance". So every change comes to an end.

## Existing records

The commit that adds or changes a calculation also notes the object to work through. The worker does
50 records at a time and remembers how far it is, so a stopped worker continues. On the two-core test
machine that is about 110 records a second, however many there are. When it changed
something, the objects that sum these follow.

- It starts no workflows, messages or webhooks.
- A locked record (posted, paid) gets a value only where it had none. What was agreed never changes.
- A record that cannot be worked out keeps its old value, is counted, and the first reason is shown.
- The Builder shows progress. Changing the calculation again starts over.
- Taking the calculation away with a rollback leaves the values as they were.

## Permissions

Adding, changing and trying a calculation need `manageMetadata`. The example shows only records the
person may read. Nobody can type into a calculated field.

## Limits

2,000 characters, 10 sums per calculation. Sums reach records that link directly to this one. Of other records, a formula reads only the one
it is part of; any other value is copied into a field first. Today's
date cannot be used, because the result is only worked out when something is saved.

## Failure cases

| Case                                                | Result                                                 |
| --------------------------------------------------- | ------------------------------------------------------ |
| Dividing by zero, or adding KES to USD, in a record | The save is refused and says which calculation and why |
| A result of another kind than before                | Refused: make a new field                              |
| A field or object the formula uses is removed       | The pipeline refuses until the formula is changed      |
| Two people change lines of one invoice at once      | One waits for the other; the total counts both         |
| The worker stops half way                           | It goes on from the last 50                            |

## Acceptance tests

1. Line total (quantity × price), document total (sum of lines), outstanding balance (invoices less
   payments, across two links): right after create, change, move, delete and restore.
2. Empty values both ways; sums over nothing; rounding.
3. Plain words for each mistake above; the right type for each kind of result.
4. Circles in one record and across objects are refused, by name.
5. Existing records: worked through in batches, resumed after a stop, no events, locked records kept.
6. Rollback; removing a used field is refused; other workspaces untouched.
7. In the browser: the three examples made in the Builder by hand.
