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
  {
    // ADR 0038: connections to connectors, their sign-in tokens, workspace connectors, OAuth sign-ins in progress.
    id: '0002_connectors',
    sql: `
ALTER TABLE ew.connections DROP CONSTRAINT connections_kind_check;
ALTER TABLE ew.connections ADD CONSTRAINT connections_kind_check CHECK (kind IN ('http', 'smtp', 'connector'));
ALTER TABLE ew.connections ADD COLUMN tokens text;
ALTER TABLE ew.connections ADD COLUMN token_info jsonb NOT NULL DEFAULT '{}';
CREATE TABLE ew.connectors (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  key text NOT NULL,
  definition jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL,
  updated_by jsonb NOT NULL,
  PRIMARY KEY (tenant_id, key)
);
CREATE TABLE ew.connection_sign_ins (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  state_hash text NOT NULL,
  connection text NOT NULL,
  user_id uuid NOT NULL,
  verifier text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, state_hash)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['connectors', 'connection_sign_ins'] LOOP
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
];
