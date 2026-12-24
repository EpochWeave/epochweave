# 0015. Web app: a metadata-driven single-page app over the command API

Status: Accepted, approved by the owner on 2026-12-24. Date: 2026-12-23.

## Context

People need one app that works for any business: CRM, property, ERP, anything a workspace builds.
It cannot know objects, fields, labels or flows in advance, and everything it does must also be
possible for the AI and API clients, through the same commands and checks.

## Decision

1. **Everything on screen comes from metadata.** The app reads `metadata.resolved` (components
   after layering, with the layer behind each property) and `workspace.myAccess` (capabilities and
   creatable objects). Lists, forms, record pages, status threads and the builder are drawn from
   them; actions you may not take are not shown, and the server checks every action anyway.
2. **One way to the platform**: `POST /v1/workspaces/:id/commands/<name>`, the same commands as
   REST, GraphQL and MCP clients. The app has no private endpoints.
3. **Builder edits are layer-aware.** A component this workspace defined is redefined; one from a
   module gets a workspace patch, so the module's value stays underneath, can be restored, and
   survives module upgrades. Locked properties cannot be edited. Every change goes through
   `metadata.apply` at the version the person saw; removing stored data asks first.
4. **Stack**: Vite and React 19 (a single-page app: the API already renders nothing, and a
   server-rendering framework adds a second server for no gain here), TanStack Query for server
   state (every write refreshes the workspace's cached reads), React Router, and our components
   (`@ew/ui/components`, the "ledger and loom" design system of WP-23). All MIT.
5. **Same origin**: production serves the app and `/v1` from one origin behind a reverse proxy, so
   the API needs no CORS. In development Vite forwards `/v1` to the API.
6. **Retry-safe writes**: records are created with an id chosen in the browser, so a retried save
   never creates twice.
7. **Components** come from shadcn/ui (style radix-mira), installed with the shadcn CLI and never
   edited; our tokens give them the EpochWeave look (AGENTS.md). The frame is a rail on a tinted
   `ground` with the work on a raised `paper` sheet; option marks (ring, dot, square) come from
   metadata colour or a status's place in its flow, never from what a state is called.
8. **Views** (docs/specs/views.md): workspace views are `view` metadata, saved through the change
   pipeline (needs `manageViews`); personal views are stored per person. Filters, sorts, grouping,
   columns, layout and search run in the database under the caller's access. Editing in the table
   saves with the record's version; kanban moves on a status field run the flow's transitions.

## Consequences

- New field types or view kinds need a renderer in the app; until then they show as text.
- Sessions are bearer tokens kept in `localStorage`, readable by any script on the page. Moving to
  an http-only, same-site session cookie with CSRF protection is a follow-up before production.
- The flow and workflow editors, calendar views, OR filter groups, relative dates, favourites,
  field-level permissions and translations are follow-ups.
