# schema

The only process that signs in as the owner of the database tables (ADR 0052). At start it applies the platform's migrations.
Then it does what the API, the worker and the console ask over the private network, with a shared token: make a workspace,
remove one that is a sandbox, unused or due for deletion, and bring a workspace's record tables in line with its metadata. It
takes no SQL. The code is in `@ew/runtime/server` (`src/schema`).

Configuration (environment): `DATABASE_OWNER_URL`, `SCHEMA_TOKEN` (at least 24 characters), `PORT` (3200), `HOST` (127.0.0.1),
`LOG_LEVEL`. `/health/live` and `/health/ready` need no token.

Run: `pnpm nx serve schema`. In development it is optional: give the other processes `DATABASE_OWNER_URL` and they do this work
themselves.
