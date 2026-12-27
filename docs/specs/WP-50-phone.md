# WP-50: works on a phone

Status: implemented with the package. No new data, permissions or commands: only screens and their tests.

## What

Every screen a client uses works on a phone 360 or 390 px wide: signing in, joining by invitation, lists,
search, a record, creating and editing, status changes, approvals, dashboards, photos and downloading a
document. The setup screens (Builder, workflows, settings) stay desktop screens; they may scroll.

## Rules for client screens

- Nothing scrolls sideways except a part that says so by its look: tabs, a board, a wide report table.
- Every button is inside the screen, and nothing covers it.
- Main actions, fields and menu entries are at least 44 px high under a finger. This follows the pointer
  (`pointer: coarse`), not the width, so a tablet gets it and a narrow desktop window does not. It is one
  rule for the shared components, not a class on each screen.
- Fields use text of 16 px under a finger: below that, iPhones zoom in when a field is tapped.
- A list shows each record as a card: its name, stage and the next columns with their labels. The table,
  with selecting, sorting by header and editing in place, is for wider screens. Sorting, filters and
  views work on both.
- Lines and related records inside a record do the same.

## Slow connections

Nothing on the first screen waits for something that is not on it. The start page is measured at the
"slow 4G" of browser tools (1.6 Mbit/s down, 150 ms), first visit and next visit.

## Browser tests

`pnpm nx run web:e2e` starts the API, the worker and the built web app on a database of its own, and
drives a phone-size browser through the client's day. It needs the same services as the other tests. CI
runs it for every push. Each test makes what it needs, so they can run alone and in any order.

## Acceptance tests

1. At 360 and 390 px, on each client screen: no sideways scrolling, no button outside the screen, main
   actions at least 44 px.
2. Join by invitation, sign out, sign in.
3. Find a record from a list and from search; open it.
4. Create a record, change a field, move it to another stage.
5. Approve something.
6. Read a dashboard.
7. Add a photo and see it.
8. Download a document.

## Limits

Tested with Chromium at phone size, not on real devices. Safari on an iPhone needs a look by hand before
the first client goes live.
