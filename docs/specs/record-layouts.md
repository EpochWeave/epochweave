# Record layouts, edit mode, navigation, screens and calculated fields

Status: approved by the owner on 2026-12-24 (design canvas "EpochWeave app: one layout system for
every record"). Decisions: ADR 0018 (layouts, navigation and screens as metadata, edit mode) and
ADR 0019 (calculated fields).

## Goal

Every object gets a good record page straight from its fields, and people change that page, the
sidebar and custom screens on the screens themselves ("edit mode"), without a separate builder and
without code. One layout can serve several objects (invoices and quotes share a document layout);
saving it changes every record that uses it.

## The page frame (same on every record)

1. **Header**: breadcrumb with previous/next, the title, a picture only when the object has one
   (people: photo or initials; companies: logo or initials; anything else: none), and the actions
   as one icon button group on the right. The header wraps on narrow screens.
2. **Field panel** (left): sections of fields, each value editable in place (Enter saves, Escape
   cancels, a failed save keeps the draft and shows the reason). The first section of an object
   with a status flow is the **stage list**: every stage, who moved the record there and when, and
   under the current stage what the next move still needs.
3. **Main area**: tabs; each tab holds blocks.
4. **What you may do**: the page asks `records.access` (whether you may change and delete this
   record) and offers only that: no inline editing, moves, workflows, share or line editing on a
   record you may only read, and no delete without the right. It is a hint for the screen; every
   change command still checks for itself.
5. **The title** is the record's name field and is changed in place on the heading itself.
6. **Touch**: controls that appear on hover elsewhere (line edit, board card menu) are always
   shown and larger on touch screens; on a narrow screen the table keeps the name column in place
   while the other columns scroll.

Drawers (shadcn Sheet, full height, from the right) preview a record, create one and edit one. They
use the same layout: the preview shows the title, the actions, the stage list and the first
section; the create drawer shows the field sections, required fields first.

## Blocks

| Block          | Shows                                                                                   |
| -------------- | --------------------------------------------------------------------------------------- |
| `fields`       | (field panel sections) a titled group of fields                                         |
| `stage`        | (field panel) the stage list with what the next move needs                              |
| `highlights`   | up to four figures: record fields, or how many related records there are                |
| `related`      | records of another object that link to this one, with a total row for money fields      |
| `lines`        | editable child rows (objects whose link to this object is marked `parent`), with totals |
| `document`     | the record as a printable page: header fields, its lines and its totals                 |
| `conversation` | child records with a text field shown as messages, with a box to add one                |
| `timeline`     | the record's history: who changed what, and stage moves                                 |
| `runs`         | workflow runs that started from this record                                             |

Every block can be limited to stages (`showWhen.stages`), to the drawer or not (`drawer`), and
hidden on phones (`phone: false`).

## Starting layouts

When an object has no layout, the page is generated from its fields:

- **standard**: stage list (if any), one section of fields, highlights of money fields, a tab per
  object that links here.
- **person** / **company** (object `picture.kind`): picture in the header, contact fields first.
- **document** (an object with `parent` children): document block first, lines tab, related tabs.
- **work** (an object with a `parent` child that has a long text field): conversation in the middle.

## Edit mode

- Entered from the record's ⋯ menu ("Edit layout"), the command menu, or the workspace menu
  ("Edit sidebar"). Offered only to people with the `manageViews` capability.
- A bar across the top says what is being edited and that saving changes every record using the
  layout, names the layout and the objects and record count it affects, and offers Undo, Cancel and
  Save layout. Leaving with unsaved changes asks first.
- On the record page: drag (or move with buttons) sections, fields, tabs and blocks; hide and show
  fields and blocks; rename tabs and sections in place; add a section, field, tab or block; open a
  block's settings in a popover next to it; add actions.
- In the sidebar: move, group and hide entries, add groups and links (see [sidebar.md](sidebar.md)).
- Save goes through the change pipeline as a tenant change (a module's layout is patched element
  by element, so a module upgrade keeps the workspace's changes).

## Navigation

One `navigation` component per workspace: elements of kind `object`, `view`, `screen`, `link` and
`folder`, ordered and optionally hidden. Without one, the sidebar
is the default of [workspace-start.md](workspace-start.md).

## Screens

A `screen` is a full-window page made of screen blocks, for work that is not a record page:

- `tiles`: records of an object as big buttons, with a search box and category chips from a select
  field. Choosing one adds a line to the basket.
- `basket`: the open record of an object (the first stage of its flow, created by me), its lines,
  its total, and its transitions as big buttons (for a till: "Paid by M-Pesa", "Paid in cash").
  `fields` are filled in on it, such as the table or a note: a choice is saved at once, text when it is
  left. A basket starts with the same values as a form for that record.
- `queue`: the records in some stages, first come first served, each as a card with its fields, its lines
  and the transitions that can be made now (a kitchen, a packing desk). `first` names the field that says
  who is first, such as a number given in the stage that joins the queue; the oldest record otherwise.
  `lines.only` names a yes/no field of the lines to show. It asks again every five seconds and shows 40
  cards, with how many wait behind them ([ADR 0051](../adr/0051-queues.md)).

What is made or moved on a screen is an ordinary record with its own record page. Screens carry the
workspace's logo.

## Calculated fields (ADR 0019)

A calculation model with `purpose: calculation` and `on: save` for an object fills the object's
fields named by its outputs whenever a record is created or updated, before the save rules run.
Its aggregates (count and sum over linked records) let a parent total its lines. When a child
record whose link is marked `parent` is created, changed or deleted, the parent is recalculated and
saved right after. People cannot type into a calculated field.

## Acceptance tests

Platform:

1. A layout, a navigation and a screen are accepted by the change pipeline; a layout that shows a
   field none of its objects has is rejected; an object that points to a missing layout is rejected.
2. `layouts.save` with `manageViews` defines a tenant layout, or patches a module's layout element
   by element; without the capability it is refused; a stale version is refused.
3. `navigation.save` and `screens.save` behave the same way.
4. A line's amount is calculated from quantity and price on create and update; a typed amount is
   replaced; an invoice's total equals the sum of its lines after a line is added, changed and
   deleted; amounts keep their currency and are exact.

Web (unit tests on a fake API, and a browser walkthrough):

5. The list page shows the title and actions in the header, then views and layout, then search,
   filters, sort and columns above the table. Filters, saved views and the board work.
6. Clicking a row opens the preview drawer at full height; "New" opens the create drawer; creating
   adds the record to the list.
7. The record page shows the stage list in the field panel, edits a value in place (Enter saves,
   Escape cancels, a rule failure keeps the draft), runs a transition from the action group.
8. A person shows an avatar with initials, a lease shows none.
9. An invoice shows the document block with its lines and totals; adding a line updates the total.
10. A ticket shows its conversation; sending a message adds it.
11. Edit mode: hide a field, rename a tab, move a block, add a block, save; reload shows the change
    on every record of the object and on every object sharing the layout; Cancel drops changes.
12. Edit the sidebar: move, hide and add a folder; save; the sidebar changes for everyone.
13. The till screen adds products to the basket, shows the total, and a payment button moves the
    sale to its paid stage. On a phone a bar keeps the total in sight.
14. A member who may only read a record sees no edit controls; `records.access` answers
    `{update, delete}` for the asking person, and a refused change is still refused by the server.
15. The record's title is changed on the heading, twice in a row, each at the version last read.
16. An address that leads nowhere shows a "page does not exist" page inside the app, and a page
    that fails while drawing offers a reload, instead of the router's developer page.
