import type { Migration } from '@ew/platform/tenancy';

/** Workspace connections. Secrets are sealed (SecretBox) and bound to the workspace and key. */
export const CONNECTIONS_MIGRATIONS: readonly Migration[] = [
  {
    id: '0007_connections',
    sql: `
CREATE TABLE ew.connections (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('http', 'smtp')),
  name text NOT NULL,
  config jsonb NOT NULL,
  secrets text,
  secrets_set text[] NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL,
  updated_by jsonb NOT NULL,
  PRIMARY KEY (tenant_id, key)
);
ALTER TABLE ew.connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.connections FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.connections
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.connections TO ew_app;
`,
  },
];
