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
];
