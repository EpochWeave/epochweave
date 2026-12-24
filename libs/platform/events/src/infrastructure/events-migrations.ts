import type { Migration } from '@ew/platform/tenancy';

export const EVENTS_MIGRATIONS: readonly Migration[] = [
  {
    id: '0003_events',
    sql: `
-- One row per handler and event: inserting it in the handler's own transaction makes handling
-- exactly once even when an event is delivered again.
CREATE TABLE ew.inbox (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  handler text NOT NULL,
  event_id uuid NOT NULL,
  processed_at timestamptz NOT NULL,
  PRIMARY KEY (handler, event_id)
);
ALTER TABLE ew.inbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.inbox FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.inbox
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT ON ew.inbox TO ew_app;

-- Failed deliveries, retried with backoff by the relay process (system role).
CREATE TABLE ew.event_failures (
  handler text NOT NULL,
  event_id uuid NOT NULL REFERENCES ew.outbox(id),
  attempts integer NOT NULL,
  last_error text NOT NULL,
  next_attempt_at timestamptz NOT NULL,
  dead boolean NOT NULL DEFAULT false,
  PRIMARY KEY (handler, event_id)
);
`,
  },
];
