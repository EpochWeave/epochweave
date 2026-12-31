# What works on a phone, and the rules for it

Only screens: no data, permission or command depends on the size of the window.

## What

Every screen a client uses works on a phone 360 or 390 px wide: signing in, joining by invitation, lists,
search, a record, creating and editing, status changes, approvals, dashboards, photos and downloading a
document. Of the setup screens, sample data,
documents and calculated fields fit a phone too; the rest of the Builder, workflows and settings stay
desktop screens and may scroll.

## Rules for client screens

- Nothing scrolls sideways except a part that says so by its look: tabs, a board, a wide report table.
- Every button is inside the screen, and nothing covers it.
- Main actions, fields and menu entries are at least 44 px high under a finger. This follows the pointer
  (`pointer: coarse`), not the width, so a tablet gets it and a narrow desktop window does not. It is one
  rule for the shared components, not a class on each screen.
- Fields use text of 16 px under a finger: below that, iPhones zoom in when a field is tapped.
- A list shows each record as a card: its name and amount, who it is about and its stage, then a few
  smaller values. The table, with selecting, sorting by header and editing in place, is for wider
  screens. Sorting, filters and views work on both.
- Lines, related records, approvals and report tables become cards with labelled values.
- What a keyboard finishes with Enter has a Save button under a finger: a date picker has no Enter key.
- The menu holds your profile, notifications and signing out, which a wide screen has in its sidebar.

## Showing what an edit does

Setup screens such as sample data, documents and calculated fields follow one idea: an edit sits beside its effect.

- **A document:** the form on the left, the page on the right, with a real record on it. It follows each
  change, and the part being edited is marked. `documents.page` gives the finished text that the PDF
  prints, so the two cannot say different things.
- **A calculated field:** fields, sums and signs to tap, each with its value; beside them the formula with
  the real numbers in it, and the result. On a phone the result stays in sight under the form.
- **Sample data:** how many records of each kind, before and after loading, each kind opening its list.
- **Photos:** tiles, not rows.

## Slow connections

Measured on the built app at 1.6 Mbit/s, 150 ms delay and a processor slowed four times, five runs, middle
value: the sign-in page on a first visit 3.2 s, from signing in to the first list 2.0 s, a list on a later
visit 2.0 s, opening a record 0.6 s.

## Browser tests

`pnpm nx run web:e2e` starts the API, the worker and the built web app on a database of its own, and
drives a phone-size browser through the client's day. It needs the same services as the other tests. CI
runs it for every pull request. Each test makes what it needs, so they can run alone and in any order.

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
9. As the owner: a record with every action, sample data, a document with its page, a calculated field.

## Limits

Tested with Chromium at phone size, not on real devices. Safari on an iPhone needs a look by hand before
the first client goes live.
