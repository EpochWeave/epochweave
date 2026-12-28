# WP-46: sample data for demos

Status: implemented with the package. Review pending: it writes and removes records in bulk, joins
transactions, and adds an index to every relation. Decision: ADR 0045.

A new workspace is empty, and an empty system convinces nobody. A module or a workspace describes
sample records as data. Someone who manages the setup loads them, puts them back as they were
after a demo, or removes them, with one action each.

## Data shape

A component of type `sample` (`sample:<namespace>.<name>`), defined by a module or in the
workspace's own layer, through the change pipeline like any other component:

```jsonc
{
  "name": "A month of hire",
  "description": "Customers, bookings and payments around today",
  "elements": [
    // A record. Its values are what someone would type.
    { "id": "amina", "object": "hire.customer", "values": { "name": "Amina Otieno (sample)", "email": "amina@example.com" } },
    {
      "id": "b1",
      "object": "hire.booking",
      "values": {
        "customer": { "$ref": "amina" },
        "start": { "$day": -3 },
        "pickup": { "$day": -3, "$time": "09:30" },
        "deposit": { "amount": "5000", "currency": "KES" },
      },
      "events": ["confirm", "handOut"], // then these status changes, in order
    },
    // A later change to an earlier record.
    { "id": "b1-back", "change": "b1", "values": { "note": "One tent torn" }, "events": ["return"] },
  ],
}
```

- Elements run from top to bottom (by `position`, then as written). `$ref` names an earlier element.
- `$day` is a number of days from today in the workspace's time zone; `$time` makes a date-time.
- Layers merge elements by id, so a workspace can change or drop one record of a module's sample.

## What the change pipeline checks

- The object and its fields exist; calculated, numbered and status fields are not typed (status
  changes only through `events`, which must be possible from the state the record is in).
- `$ref` names an earlier element of the object the relation points to; `$day` is on a date field
  and `$time` on a date-time field; choices exist.
- Required fields are given.
- Email addresses use a reserved domain (`example.com`, `.example`, `.test`), so a workflow someone
  starts later during a demo cannot write to a real person.

## Loading, resetting, removing

- Each is a request (`sampleData.load`, `.reset`, `.remove`) that the worker carries out, since a
  full sample takes seconds. `sampleData.status` says what is defined, what is loaded, what is
  running and why the last request failed.
- **Load** creates every record through the normal commands, as the person who asked: extensions,
  rules, calculations, numbers, status flows and history all run. Then calculated fields are worked
  out once more, because totals that a workflow would refresh have no workflow here.
- All of it is one transaction. A failure at any element leaves nothing, and the error names the
  element.
- **No events are written** while loading or removing, so no workflow, message, webhook or module
  event starts. An extension that tries to call an outside service is refused.
- Loading when sample records are there already is refused; a request that is waiting or running
  refuses another.
- **Remove** deletes sample records only. They leave every list, and "Recently deleted" does not
  offer them. Numbers of an object with no other records start again from 1.
- **Reset** is remove and load in one transaction.

## Records people entered

Removing never deletes or changes a record a person entered.

- A person's record that links to a sample record (or a sample record someone linked to a person's
  record) is a conflict. `sampleData.preview` lists each one, and remove and reset are refused with
  the same list until the person decides: go back and change the links, or **keep** the sample
  records in use. A kept record becomes an ordinary record, with the sample records it needs: those it
  links to and its own lines.
- Sample records changed since loading (a status moved during a demo) are removed with the rest;
  the preview says how many.

## Permissions

- Load, reset, remove and preview need `manageMetadata`. Status is for every member, because the
  notice is.
- While loading, the person's own rights apply to every record. The one exception is a status
  change limited to certain roles: sample data may make it, or a demo of an approval could not be
  prepared by the owner. Someone who manages the setup can already change those roles.
- Everything is under row-level security; `ew.sample_records` and `ew.sample_requests` are tenant
  tables.

## On screen

- Settings > Sample data: what is defined, with Load, Reset and Remove, and the conflicts.
- Every page says "This workspace holds sample data" while it does.
- A sandbox that copies records keeps knowing which are sample.

## Limits

500 elements in one sample, 2,000 in a workspace. 20 status changes per element. The preview names
up to 50 conflicts and says how many there are.

## Failure cases

| Case                                                              | Result                                                                |
| ----------------------------------------------------------------- | --------------------------------------------------------------------- |
| A rule refuses element 40 of 60                                   | Nothing is loaded; the error names the element and the rule           |
| The worker stops half way                                         | The transaction rolls back; the next worker starts again              |
| Two people press Load                                             | One request; the other is told it is already running                  |
| A person links to a sample record between the preview and the job | The job refuses with the same explanation; nothing is removed         |
| A module with sample records is uninstalled                       | Its records leave with it and are still known as sample if it returns |
| An unexpected error                                               | Tried three times, then reported on the settings page                 |

## Acceptance tests

1. Linked records, dates relative to today in the workspace's time zone, money, statuses and
   calculated totals load as described.
2. No outbox row, workflow run or outside call comes from loading, resetting or removing.
3. A failing element leaves no record, history, number or mark.
4. Loading twice does not duplicate; running the same request twice does no harm.
5. Remove leaves a person's records untouched, refuses while one links to a sample record, and with
   "keep" keeps exactly what is needed.
6. Reset puts back what was changed, relative to the new today.
7. Members without `manageMetadata` cannot load, reset, remove or preview.
8. Another workspace's sample records are neither visible nor removable.
9. The pipeline refuses each mistake listed above.
10. In the browser: load, see the notice, meet a conflict, keep, remove.
