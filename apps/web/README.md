# web

The EpochWeave web app: a single-page app (Vite, React) that draws every screen from the
workspace's metadata and does everything through the platform's commands (ADR 0015).

- Records: views (docs/specs/views.md) with a view bar for search, filters, sorts, grouping,
  fields and layout; a grid edited like a spreadsheet; a kanban board; saved views for you or the
  workspace. Record pages with the status thread of each flow, history and sharing.
- Work: the inbox of approvals and forms workflows wait on, and recent workflow runs.
- Builder (people who manage metadata): objects and fields, layer-aware: changes to module
  components are kept as workspace patches and can be undone; history with roll back.
- Settings: time zone, members and invitations, roles and their grants, agents, connections.
- Ctrl+K (⌘K) opens the command menu from anywhere.

Run: start the API (`pnpm nx serve api`), then `pnpm nx serve web` and open http://localhost:5173.
`EW_API_URL` points the development proxy at another API. Build: `pnpm nx build web` (to
`dist/apps/web`); serve it and `/v1` from one origin.

Tests (`pnpm nx test web`) render the real routes against an in-memory stand-in for the API.
