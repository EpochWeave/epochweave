# worker

Background process. Today it runs the event relay (`RelayLoop`): it drains the outbox to
subscribed handlers, waits when idle, and retries failed deliveries on a timer. Several workers
can run at once; the inbox keeps handling exactly once. It also applies queued permission
changes to OpenFGA (`AccessControl.flush`) so a change the API could not apply is retried. Workflows (WP-14) will run here too.

Configuration (environment): `DATABASE_OWNER_URL`, `DATABASE_APP_URL`, `LOG_LEVEL`,
`OPENFGA_URL`, `OPENFGA_STORE`, `OPENFGA_TOKEN`,
`AUTHZ_FLUSH_EVERY_MS`, `RELAY_IDLE_MS`, `RELAY_RETRY_EVERY_MS`, `RELAY_BATCH`. Run: `pnpm nx serve worker`.
