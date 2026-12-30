# Spec: views (table, kanban, calendar), filters, sorting, grouping, editing in place

Status: built in WP-24b (2026-12-23), except where marked later. Written in our own words from the public user guide of
The reference CRM (its public user guide, read 2026-12-23) and general CRM practice. **No source code of the reference CRM
was read.** Build sessions use this spec, never the reference CRM's code (AGENTS.md, clean room). Where we
differ on purpose, the spec says so.

## 1. Views

A view is a saved way to look at one object's records.

- **What a view keeps**: layout (table, kanban or calendar), filters, sorts, grouping, the
  fields shown with their order and widths, and for kanban the field that makes the columns and
  whether cards are compact.
- **Where views live** (ours): shared views are metadata components of type `view`, so modules can
  ship them and workspaces can patch them like any other component (layers, history, roll back).
  Personal views are stored per person and never become metadata.
- **Visibility**: _Workspace_ (everyone sees it) or _Only me_. Saving or changing a workspace view
  needs the `manageViews` capability. Without it, new views are personal.
- **Default view**: every object always has an "All <plural>" view. It cannot be deleted or made
  personal. If no view is defined, the app makes one from the fields (it is not stored until
  someone saves a change to it).
- **Switching**: a view menu at the top left of the object page lists workspace views, then
  personal ones. The chosen view is remembered per person and object, and appears in the URL
  (`?view=`), so a link opens the same view.
- **Unsaved changes**: changing filters, sorts, grouping or columns applies at once but is not
  saved. The view bar then shows **Reset** (back to the saved view) and **Save** (update this view)
  with a menu for **Save as new view**. On the default view, and on a workspace view you may not
  change, only Save as new view is offered.
- **Manage**: from the view menu: rename, duplicate, delete (asks first; the default cannot be
  deleted), change visibility (needs `manageViews`).
- Later (not in this package): favourites in the sidebar, reordering views by drag, view icons,
  export and import.

## 2. Filters

- **Add**: Filter button in the view bar → pick a field → its chip appears and opens for a value.
  A filter applies as soon as it has a value. A chip left without a value disappears when closed.
- **Chip**: shows field, condition and value. Clicking it reopens it to change condition or value.
  X removes it. A record must meet every chip. **Or** in an open chip adds another condition, on any field: the chip then lets
  through what meets one of them. (Filters on related records' fields are later.)
- **Conditions by field type**:
  - text, long text, email, phone, link: contains, doesn't contain, is, is not, is empty, is not
    empty. Contains ignores case.
  - integer, decimal, money: is, is not, more than (>), at least (≥), less than (<), at most (≤), is empty, is not empty. Money
    compares amounts.
  - date, date and time: is, before, on or after, is empty, is not empty. (Relative dates such as
    "in the past 7 days" later.)
  - select, status, relation: is any of, is none of, is empty, is not empty (several values).
  - multi-select: contains any of, is empty, is not empty.
  - yes/no: is yes, is no.
- **Search**: a search box in the view bar finds records whose text fields contain the words.
- **Backend** (ours): `records.list` gains `notContains`, `notIn` and `search`; all conditions run
  in the database under the caller's access, never in the browser.

## 3. Sorting

- Sort button → pick a field and direction; it applies at once. Several sorts: the first decides,
  later ones order ties. Chips show each sort; X removes it.
- Clicking a column header's menu → Sort ascending / descending (replaces the sorts with that
  one).

## 4. Table

- **Columns**: show or hide fields (Fields menu with a switch per field), reorder by dragging the
  header (or in the Fields menu), resize by dragging the header's right edge. Widths and order are
  part of the view.
- **Header menu** per column: sort ascending, sort descending, hide; for people who manage
  metadata also "Edit field".
- **Editing in place**: a cell is selected by click or arrow keys; Enter or typing starts editing;
  Enter or clicking away saves; Escape cancels. Tab moves to the next cell. Status cells move only
  through their flow's transitions (a menu of allowed moves; blocked moves say why). Saving uses
  the record's version, so a conflicting edit is refused with a message rather than overwriting.
  Fields that are read-only, or records you may not edit, do not enter editing.
- **Opening**: the first column's name opens the record page.
- **Grouping**: Group by a select or status field: rows in collapsible sections with a count.
- **Adding**: "New" at the top (and at the bottom of the table) opens the new-record form, prefilled
  with values that the current filters imply (e.g. filtered to Stage is Open → Stage is Open).
- **Selection** with a checkbox per row: delete the selected records (asks first). (More bulk
  actions later.)
- **Footer**: the number of records matched.

## 5. Kanban

- Needs a select or status field to make the columns; one column per option or state, in their
  defined order, plus "No value" when records have none.
- **Cards** show the record name and the view's visible fields; **Compact** shows the name only.
- **Moving**: drag a card to another column. For a status field this runs the flow's transition
  to that state; if none is allowed the card returns and the reason is shown. For a select field
  it updates the value. Moves are optimistic and roll back on refusal.
- **Column header**: the option label and a count of its records (sum of a number field later).
- **Adding**: "+" in a column opens the new-record form with that column's value set (not for
  status: new records start where the flow starts).
- Filters, sorts and search work as in the table.

## 6. Design rules (ours)

- One component library (`@ew/ui/components`, built on shadcn/ui with our tokens) everywhere; the
  app writes no one-off controls.
- Dense, ruled tables; quiet chrome; one accent colour; the status thread stays the bold element.
- Everything works with the keyboard and a screen reader; everything works on a phone (on narrow
  screens the view bar collapses into one menu and kanban columns scroll sideways).

## Sources

- The reference CRM user guide, Views and pipelines: overview, table views, kanban views, filters and
  sorting, view settings (public user guide), read 2026-12-23.

## Calendar (2026-12-29)

- Offered when the object has a date or date-time. **Show** picks the date, an optional last day for records that take several,
  the choice or stage that marks them, and what is written beside the name.
- A month or a week, from Monday. A moment stands on its day in the workspace's time zone, not the browser's. A record over
  several days is one bar; a day of the month holds three and then says how many more.
- Dragging moves the record by whole days: both dates, and a moment keeps its time on the wall. A calculated date cannot be
  dragged. The plus on a day starts a new record there.
- On a phone the month is small, with a mark where something is, and the chosen day is a list.
- Filters and search apply. It reads the days shown and what is still going on in them, at most 1,000 records, and says so.
