# worker

Background process. Today it runs the event relay (`RelayLoop`): it drains the outbox to
subscribed handlers, waits when idle, and retries failed deliveries on a timer. Several workers
can run at once; the inbox keeps handling exactly once. Workflows (WP-14) will run here too.

Configuration (environment): `DATABASE_OWNER_URL`, `DATABASE_APP_URL`, `LOG_LEVEL`,
`RELAY_IDLE_MS`, `RELAY_RETRY_EVERY_MS`, `RELAY_BATCH`. Run: `pnpm nx serve worker`.
