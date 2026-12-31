# worker

Background process on the shared platform (`@ew/runtime/server`):

- the event relay (`RelayLoop`): outbox → handlers, idle back-off, timed retries; record events
  start workflows (exactly once per event, through the inbox);
- workflows (`WorkflowEngine.take`): new, woken and due runs, those of up to `WORKFLOW_LANES` workspaces side by side and
  those of one workspace in turn;
- housekeeping: delivered events and expired sign-in steps older than `KEEP_EVENTS_DAYS` are deleted;
- permission changes the API could not apply to OpenFGA (`AccessControl.flush`).

Several workers can run at once: events and runs are leased to one of them.

Configuration (environment): `DATABASE_SYSTEM_URL`, `DATABASE_APP_URL`, `SCHEMA_URL` and
`SCHEMA_TOKEN` (or, in development, `DATABASE_OWNER_URL`), `OPENFGA_URL`,
`OPENFGA_STORE`, `OPENFGA_TOKEN`, `MODULE_REGISTRY`, `LOG_LEVEL`, `WORKFLOW_TICK_MS`,
`WORKFLOW_LANES`, `HOUSEKEEPING_EVERY_MS`, `KEEP_EVENTS_DAYS`,
`AUTHZ_FLUSH_EVERY_MS`, `RELAY_IDLE_MS`, `RELAY_RETRY_EVERY_MS`, `RELAY_BATCH`. Module registry (ADR 0030): `REGISTRY_PUBLIC_KEY` (PEM), to load approved packages.
Run: `pnpm nx serve worker`.
