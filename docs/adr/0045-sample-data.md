# 0045. Sample data is a component, loaded in one joined transaction without events

Date: 2026-12-27. Status: accepted, pending human review (WP-46).

## Context

A demo needs a workspace full of believable records that can be put back after each showing and
removed before handover, without touching what people entered. Records are written by commands, each
in its own transaction, and every write leaves an event that starts workflows.

## Decisions

1. **A new component type, `sample`.** Modules ship it, workspaces define or patch it, and the change
   pipeline checks it. It is a script of records and changes to them, run in order, so references
   only look back and cannot form a circle.
2. **One joined transaction.** `TenantDatabase.joined` makes every transaction opened for the
   workspace inside it part of one. The normal write path runs unchanged and the whole load commits or
   nothing does. The alternative, deleting what was made after a failure, can itself fail. If any part
   inside throws, the whole transaction is refused, even when the caller caught the error.
3. **No events.** A joined transaction can hold events back: history is written, the outbox is
   not. Marking events and teaching each handler to skip them would trust every present and future
   handler.
4. **Removal is the normal soft delete**, by a list of what was loaded (`ew.sample_records`). The
   runtime login still cannot delete rows of record tables. The list stays, so deleted sample records
   are not offered in "Recently deleted".
5. **The worker does it.** A full sample takes seconds. The request row is locked while a worker
   runs it, and a request that was already carried out does nothing the second time.
6. **Every relation column gets an index**, made with the column. Finding what links to a record,
   summing linked records and foreign-key checks all search by it. Existing workspaces get it with
   their next metadata change.

## Consequences

- Module logic that depends on a workflow having run is not in sample data, except calculated
  fields, which are worked out again at the end.
- A joined transaction holds one connection and its row locks until it ends, so it is only for
  bounded work in the worker.
