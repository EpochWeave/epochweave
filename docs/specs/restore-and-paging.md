# Bringing back deleted records, and lists in pages

How a deleted record is restored and how long lists are read page by page. Code: `libs/platform/data`.

## Restore

Deleting a record is a soft delete: the row stays, hidden from every read, with its audit
trail. People can bring it back.

- `records.deleted {object, limit?, after?}`: the object's deleted records, most recently
  deleted first, each with when it was deleted and who deleted it. Same read scope as
  `records.list`: a member who may read only some records sees only those.
- `records.restore {object, id, version}`: brings one deleted record back.
  - Allowed where the person could delete it (`canRecord(…, 'delete')`), checked like delete.
  - Optimistic concurrency: `version` is the deleted record's version, as `records.deleted`
    shows it. A stale version is refused with `VERSION_CONFLICT`.
  - A record that is not deleted, or not there, is `NOT_FOUND`.
  - A unique field whose value another live record took meanwhile is refused with
    `CONFLICT`, naming the field, and nothing changes.
  - In one transaction: `deleted_at` cleared, `version` + 1, `updated_by` the person,
    an audit entry `restore` (before: null, after: the values) and an outbox event
    `record.restored` (version 1, same payload shape as the other record events).
  - Records whose calculated totals depend on it (a restored invoice line) are recalculated,
    as after any change.
- Web app: the list page's ⋯ menu has **Recently deleted**, a drawer listing deleted records
  with **Restore** on each (only where allowed). Deleting a record shows a toast with **Undo**,
  which restores it.

## Keyset paging

`records.list` pages with a cursor. Offsets get slower the deeper a list goes and can skip or
repeat rows when records are added between pages. The cursor now carries the last row's sort
values and id ("keyset"), so each page continues exactly after the previous one.

- The order is the requested sorts (each with NULLS LAST), then `created_at`, then `id`, so
  every row has one place.
- The next page asks for rows strictly after the last row in that order, with the same NULLS
  LAST rule for each sort, in SQL, using the table's columns (no offset).
- Cursors are opaque (`k.` + base64url JSON). Old offset cursors from earlier clients still
  work for one release (expand, then contract).
- A cursor from a different sort is refused with `VALIDATION_FAILED`.

## Acceptance tests

1. Deleted records are listed newest first, with who deleted them; a restricted reader sees
   only those in their scope.
2. Restore brings the record back into lists and gets, with version + 1, an audit entry
   `restore` and one `record.restored` event.
3. Restoring with a stale version, a live record or a missing id is refused and changes nothing.
4. Restoring when a unique value was taken meanwhile is refused with `CONFLICT` and changes nothing.
5. Another workspace cannot list or restore the record.
6. A viewer (no delete right) cannot restore; the web app offers no Restore to them.
7. Restoring an invoice line puts its amount back in the invoice total.
8. Keyset paging walks 1,000 records in pages of 37 under every sort (text, number, money,
   date with empty values, descending) and returns each record exactly once, in order,
   including when records are added between pages.
9. An old offset cursor still returns the next page; a cursor from another sort is refused.
10. In the browser: delete a lease, Undo brings it back; delete another, restore it from
    Recently deleted.
