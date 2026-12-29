# 0051. Records can wait in a queue on a work screen

Date: 2026-12-29. Status: accepted, pending human review. Extends ADR 0018.

## Context

Some people do not work on lists. A cook needs what to make next, with its lines, large, in the order it came,
and one button to say it is done. A board shows records without their lines and does not say who is first.

## Decision

A work screen has a third block, `queue`: the records of an object in given stages, in the order of one field,
with their lines and the moves out of their stage. It knows nothing of kitchens: a packing desk or a repair
bench is the same block with other data. A basket can also ask for fields of its record.

The order is data: a sequence given when the record enters the first stage of the queue numbers records as they
join it. Without such a field the oldest record is first.

It asks the server again every five seconds instead of holding a connection open. That is one small read per open
screen, it works through every proxy, and a screen that lost its connection recovers by itself.

## Consequences

- A record may take up to five seconds to appear.
- Only 40 cards are drawn; the rest are counted.
- The Builder has no page for screens yet: they come with a module, a change set or Build with AI.
