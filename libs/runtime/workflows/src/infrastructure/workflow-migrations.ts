import type { Migration } from '@ew/platform/tenancy';

/**
 * Durable workflow state, per workspace under row-level security. A run keeps the definition it
 * started with; the journal records every finished step so a run can be replayed after a restart
 * without doing a step twice; tasks are the approvals and forms people answer.
 */
export const WORKFLOW_MIGRATIONS: readonly Migration[] = [
  {
    id: '0005_workflows',
    sql: `
CREATE TABLE ew.workflow_runs (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  workflow text NOT NULL,
  definition jsonb NOT NULL,
  trigger jsonb NOT NULL,
  actor jsonb NOT NULL,
  depth integer NOT NULL DEFAULT 1,
  status text NOT NULL CHECK (status IN ('running', 'waiting', 'completed', 'failed', 'cancelled')),
  wake_at timestamptz,
  wake_requested boolean NOT NULL DEFAULT false,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  error jsonb,
  started_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  finished_at timestamptz
);
CREATE INDEX workflow_runs_due ON ew.workflow_runs (wake_at) WHERE status IN ('running', 'waiting');
CREATE INDEX workflow_runs_tenant ON ew.workflow_runs (tenant_id, workflow, started_at DESC);
CREATE TABLE ew.workflow_journal (
  run_id uuid NOT NULL REFERENCES ew.workflow_runs(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  path text NOT NULL,
  status text NOT NULL CHECK (status IN ('started', 'waiting', 'done')),
  output jsonb,
  wake_at timestamptz,
  at timestamptz NOT NULL,
  PRIMARY KEY (run_id, path)
);
CREATE TABLE ew.workflow_tasks (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  run_id uuid NOT NULL REFERENCES ew.workflow_runs(id) ON DELETE CASCADE,
  path text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('approval', 'form')),
  title text NOT NULL,
  description jsonb,
  roles text[] NOT NULL DEFAULT '{}',
  users uuid[] NOT NULL DEFAULT '{}',
  fields jsonb,
  status text NOT NULL CHECK (status IN ('open', 'done', 'expired', 'cancelled')),
  result jsonb,
  decided_by jsonb,
  created_at timestamptz NOT NULL,
  due_at timestamptz,
  decided_at timestamptz,
  UNIQUE (run_id, path)
);
CREATE INDEX workflow_tasks_open ON ew.workflow_tasks (tenant_id, created_at) WHERE status = 'open';
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['workflow_runs', 'workflow_journal', 'workflow_tasks'] LOOP
    EXECUTE format('ALTER TABLE ew.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE ew.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON ew.%I
      USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON ew.%I TO ew_app', t);
  END LOOP;
END $$;
`,
  },
  {
    id: '0006_workflow_triggers',
    sql: `
-- Schedules and webhooks follow the workspace metadata (synced after every change). A scheduled or
-- webhook run acts as run_as: the person who last saved the workflow.
CREATE TABLE ew.workflow_schedules (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  workflow text NOT NULL,
  cron text NOT NULL,
  time_zone text NOT NULL,
  definition_hash text NOT NULL,
  run_as jsonb NOT NULL,
  next_at timestamptz NOT NULL,
  last_at timestamptz,
  metadata_version integer NOT NULL,
  PRIMARY KEY (tenant_id, workflow)
);
CREATE INDEX workflow_schedules_due ON ew.workflow_schedules (next_at);
CREATE TABLE ew.workflow_webhooks (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  workflow text NOT NULL,
  path text NOT NULL,
  secret text NOT NULL,
  definition_hash text NOT NULL,
  run_as jsonb NOT NULL,
  metadata_version integer NOT NULL,
  rotated_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, workflow),
  UNIQUE (tenant_id, path)
);
-- The metadata version each workspace's triggers were last synced to; the worker heals lags.
CREATE TABLE ew.workflow_trigger_sync (
  tenant_id uuid PRIMARY KEY REFERENCES ew.tenants(id),
  metadata_version integer NOT NULL,
  synced_at timestamptz NOT NULL
);
CREATE TABLE ew.workflow_deliveries (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  workflow text NOT NULL,
  delivery text NOT NULL,
  run_id uuid NOT NULL,
  received_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, workflow, delivery)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['workflow_schedules', 'workflow_webhooks', 'workflow_deliveries', 'workflow_trigger_sync'] LOOP
    EXECUTE format('ALTER TABLE ew.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE ew.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON ew.%I
      USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ew.%I TO ew_app', t);
  END LOOP;
END $$;
`,
  },
  {
    // ADR 0038: connector triggers. Poll rows are checked by the worker; webhook rows are found by
    // their token's hash. `state` keeps the last item ids seen and the last poll time.
    id: '0007_workflow_connector_triggers',
    sql: `
CREATE TABLE ew.workflow_connector_triggers (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  workflow text NOT NULL,
  connection text NOT NULL,
  trigger text NOT NULL,
  settings jsonb NOT NULL DEFAULT '{}',
  definition_hash text NOT NULL,
  run_as jsonb NOT NULL,
  token text NOT NULL,
  token_hash text NOT NULL,
  next_poll_at timestamptz,
  state jsonb NOT NULL DEFAULT '{}',
  primed boolean NOT NULL DEFAULT false,
  failures integer NOT NULL DEFAULT 0,
  last_error text,
  metadata_version integer NOT NULL,
  PRIMARY KEY (tenant_id, workflow),
  UNIQUE (tenant_id, token_hash)
);
CREATE INDEX workflow_connector_triggers_due ON ew.workflow_connector_triggers (next_poll_at) WHERE next_poll_at IS NOT NULL;
ALTER TABLE ew.workflow_connector_triggers ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.workflow_connector_triggers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.workflow_connector_triggers
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.workflow_connector_triggers TO ew_app;
`,
  },
  {
    // Drafts of workflows, saved as people edit (autosave) and kept until published or discarded.
    // One per workflow per workspace, shared by everyone who edits it; a new workflow's draft has
    // the id it will get when published.
    id: '0008_workflow_drafts',
    sql: `
CREATE TABLE ew.workflow_drafts (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  workflow text NOT NULL,
  props jsonb NOT NULL,
  saved_by jsonb NOT NULL,
  saved_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, workflow)
);
ALTER TABLE ew.workflow_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.workflow_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.workflow_drafts
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.workflow_drafts TO ew_app;
`,
  },
  {
    // The run inspector (ADR 0041): what each step was given, how it failed, and when it started.
    id: '0009_workflow_journal_inspect',
    sql: `
ALTER TABLE ew.workflow_journal
  ADD COLUMN input jsonb,
  ADD COLUMN error jsonb,
  ADD COLUMN started_at timestamptz;
ALTER TABLE ew.workflow_journal DROP CONSTRAINT workflow_journal_status_check;
ALTER TABLE ew.workflow_journal ADD CONSTRAINT workflow_journal_status_check
  CHECK (status IN ('started', 'waiting', 'done', 'failed'));
`,
  },
  {
    // Each workspace's runs are taken in their order, and old events are found by their age (ADR 0064).
    id: '0010_workflow_lanes_and_housekeeping',
    sql: `
CREATE INDEX workflow_runs_lane ON ew.workflow_runs (tenant_id, updated_at) WHERE status IN ('running', 'waiting');
CREATE INDEX workflow_deliveries_age ON ew.workflow_deliveries (received_at);
CREATE INDEX outbox_published ON ew.outbox (published_at) WHERE published_at IS NOT NULL;
CREATE INDEX inbox_age ON ew.inbox (processed_at);
`,
  },
];
