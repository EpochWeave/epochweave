# 0049. Things that can run out are counted by the platform, under a lock

Date: 2026-12-27. Status: accepted. Extends ADR 0021.

## Context

Tents, rooms, vehicles, places in a class, a fitter's day: many businesses promise something they have
only so many of, for a period. Rules could not keep that promise. A rule reads other records before the
save, and a guard holds only the record that moves, so two bookings for the last tent were both right
when they looked. Adding up what overlaps is wrong too: two bookings that never meet do not add up.

## Decision

An object may declare its `capacity`: the link to what is taken (`resource`), how much of it
(`quantity`, one when absent), from when to when (`from`, `to`), how much there is (`limit`, a field of
the linked record), and when the record counts (`while` a status is one of these). `from`, `to` and
`while` may be read one relation away, on the record it is part of, such as a booking. Dates include
the last day; date-times end when they end. With `openWhile`, a record in that status counts until now
even after its end: what has not come back is not free.

After a save, and in the same transaction, the platform looks at whether the save takes more than
before: a new record, a larger quantity, another resource, an earlier start, a later end, a status that
now counts, on the record or on the one it is part of. If so it locks the resources, in the order of their ids,
and finds the busiest moment of the period. More than there is refuses the whole save.

- Locks come first and the count after, so the second of two saves sees the first.
- Only a save that takes more is refused. A return, or fewer pieces than we thought, is a fact; a
  shortage it causes is shown and stops new promises, not the truth.

`capacity.free` answers the same question before anyone promises anything.

## Alternatives

- **A database exclusion constraint** keeps one booking per room, but cannot count to 200 chairs.
- **Serializable transactions** would do it, but every save in the workspace could then be asked to
  retry, and the rule would still have to find the busiest day.
- **A lock option on ordinary rules** needs several pieces (locks, a peak measure, a check of all lines
  when the booking moves) that only work when a module combines them correctly.

## Consequences

- Saves that take from the same thing at the same moment wait for each other, for the length of a save.
- Totals that follow from a save are not checked again: taking back a return that was entered by mistake
  makes a booking hold more than before, and the save goes through. It shows as a shortage.
- One capacity per object. A thing without a number of its own counts as one of each ([ADR 0067](0067-ai-that-proves-what-it-builds.md)).
