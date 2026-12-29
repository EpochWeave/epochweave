# 0055. A role can hide fields, and hidden values leave the server for nobody who holds it

Date: 2026-12-29. Status: accepted (WP-59, asked for by the owner), pending human review.

## Context

Rights went as far as records. A front desk that may read rooms also read what each costs to run, and a cleaner given a job read
what it pays. Leaving a field off a page hid nothing: lists, search, reports and the API still gave it.

## Decisions

1. **A role lists the fields of an object it hides** (`hide`, in Settings > Roles). Its holders neither see nor change them. The
   owner role hides nothing. For an agent, what its own role hides counts as well as what its person's role hides.
2. **The server reads with a narrower object.** Whatever is read for someone uses the object without its hidden fields
   (`withoutFields`), so a value cannot come out by a route that nobody thought of filtering: records, lists, search, counts, group
   totals, links' names, history, deleted records, files, reports, exports and the assistant all go through it.
3. **Asking is refused as well as showing.** Filtering, sorting or grouping by a hidden field would give its value away by trial,
   so it is refused with "your role does not see". A money field takes its amount in the workspace's currency with it.
4. **A report shows what it can.** Blocks made of a hidden field are left out and say why; a list of records loses the column. A
   document that prints one is refused, since a document is whole or not made (ADR 0047).
5. **What depends on the field still works.** Rules, calculations and numbering use the whole record. Someone assigned to a record
   by a field they do not see keeps their rights on it. The steps of a workflow see every field: whoever built it chose what it
   reads and where that goes.
6. **Nobody opens to others what is kept from them:** a role made or changed by someone must hide what theirs hides.

## Consequences

- Whoever may change objects and workflows can find a way to a hidden value, by a calculation or a workflow. Hiding is meant for
  people who use the system, not for those who build it.
- The names of fields are not secret: they are in the workspace's description that every member's app loads.
- An interface or a view that filters by a hidden field shows its readers an error, not a wrong list.
- A required field that a role hides stops that role from creating records; give it a default or a workflow.
