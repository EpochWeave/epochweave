# ADR 0018: Record layouts, navigation and screens as metadata, changed in edit mode

Status: Accepted (owner approved the design on 2026-12-24)

## Context

Record pages were hand-written for every object kind, so a workspace could not change them, and
the page looked the same for a lease, a person and an invoice. Businesses need different pages for
different kinds of records (a document, a person, a work item), a sidebar they can arrange, and a
few full-window screens (a till). The owner asked for these to be changed on the screens themselves,
as in mature CRMs, not in a separate builder.

## Decision

- Three new component types, resolved by layer like every other component:
  - `layout:<ns>.<name>`: `{ name, template, elements }`. Elements are flat, each with an `id`,
    a `kind` (`section`, `field`, `tab`, `block`, `action`), an optional `parent` and `position`,
    and `hidden`. Flat elements reuse the layering's element-by-element merge, so a workspace can
    move one field of a module's layout and keep it across upgrades.
  - `navigation:workspace`: elements of kind `object`, `view`, `screen`, `link`, `folder`.
  - `screen:<ns>.<name>`: `{ name, icon, elements }` with screen blocks (`tiles`, `basket`).
- An object chooses its layout with `layout` (a layout id). Several objects may share one layout;
  a field element that an object does not have is skipped for that object. The pipeline rejects a
  layout field that none of its objects have, and an object that points to a missing layout.
- An object may declare `picture: { kind: 'person' | 'company', field? }`. Only such objects show
  an avatar; others show none.
- A relation field may be marked `parent: true`: the record is part of its target (lines of an
  invoice, messages of a ticket). Layouts use this to find lines and conversations without naming
  objects, which is what lets invoices and quotes share one layout.
- Without a layout the web app generates one from the fields (standard, person, company, document
  or work template). Saving in edit mode stores the generated layout as a tenant component.
- Changing workspace layouts, navigation and screens needs the existing `manageViews` capability
  (they are how the workspace sees its data, like workspace views). No new capability: permissions
  do not change.
- Commands `layouts.save`, `navigation.save` and `screens.save` (UI, API and MCP alike) write
  through the change pipeline with optimistic versions, like `views.save`.
- The web app renders blocks with shadcn components only; drag and drop uses dnd-kit (MIT) with
  keyboard sensors, and every move also has buttons, so editing works without a mouse.

## Consequences

- Product modules can ship layouts, a navigation suggestion and screens as data.
- A layout change affects every record of every object using it; the edit bar says so before saving.
- Screen blocks are platform blocks. Module-supplied UI blocks (code) are a later step: they need a
  sandboxed rendering contract and stay out of scope here.
