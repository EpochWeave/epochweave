# 0051. Interfaces are their own packages, matched to each client's fields

Date: 2026-12-29. Status: accepted by the owner as a test, pending human review. Extends ADR 0018, 0030 and 0039.

## Context

Clients need pages that no list, form or block makes: a building to pick a flat from, a day to fill. Writing one into the
app for each client is not a builder, and a kit of blocks only covers what someone thought of. Modules cannot carry browser
code (ADR 0030), and a page tied to one module's objects cannot serve a client who keeps the same thing under other names.

## Decision

An **interface** is a React page published on its own, beside modules and connectors. A module holds the business side; an
interface holds what people see. Each has its own version, review and updates.

- **It names what it needs, not where it is.** Its manifest lists needs (a name, a price, which value means free), choices,
  and what people can send. A workspace matches each to its own object and fields. A `screen` keeps the match, so roles, the
  sidebar, history and rollback work as they do for screens.
- **It never adds objects or fields.** With something missing it says so and cannot be saved. The server checks this too, and
  the change pipeline refuses to remove a field an interface uses.
- **A new version is offered, never applied.** Choosing it keeps the match and asks for what is new. A pulled version keeps
  working where it is used.
- **Packages are `ewui/1`:** manifest, one script, one stylesheet, signed like module packages. Staff approve; the registry signs.

The code is another developer's, so it is held apart:

- It runs in a frame with an origin of its own. The page's policy allows that one script, by its hash, and no network, storage,
  forms or other pages. The app's own policy keeps the frame from going anywhere else; if it tries, it is taken down.
- It gets only the matched values, never the records. The app reads and saves with the person's own permissions.
- It may ask to save one record at a time, only after a press inside it. The app builds the record from matched answers.

## Consequences

- A person's names and numbers are safe from the package, but not from what it draws: it could show a wrong price. Review
  still matters.
- It shows at most 500 records, one object, and saves one new record. It cannot change a record, show a photo or open a page.
- Only signed-in people can open one. A page for the public needs its own decision.
- Every package carries React and the shared components (about 560 KB before compression).
