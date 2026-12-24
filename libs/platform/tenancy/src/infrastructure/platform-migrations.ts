/**
 * Platform schema `ew`. Every tenant-owned row carries tenant_id and is protected by row-level
 * security keyed on the transaction setting app.tenant_id, forced even for the table owner.
 * The runtime role ew_app has no BYPASSRLS and owns nothing.
 */
export interface Migration {
  readonly id: string;
  readonly sql: string;
}

const tenantPolicy = (table: string): string => `
ALTER TABLE ew.${table} ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.${table} FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.${table}
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);`;

export const PLATFORM_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_platform',
    sql: `
CREATE SCHEMA IF NOT EXISTS ew;
GRANT USAGE ON SCHEMA ew TO ew_app;

CREATE TABLE ew.tenants (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON ew.tenants TO ew_app;

CREATE TABLE ew.workspace_metadata (
  tenant_id uuid PRIMARY KEY REFERENCES ew.tenants(id),
  version integer NOT NULL CHECK (version >= 0),
  requested jsonb NOT NULL,
  tenant_entries jsonb NOT NULL
);
CREATE TABLE ew.metadata_versions (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  version integer NOT NULL,
  at timestamptz NOT NULL,
  actor jsonb NOT NULL,
  title text NOT NULL,
  source text NOT NULL,
  ops jsonb NOT NULL,
  report jsonb NOT NULL,
  snapshot jsonb NOT NULL,
  PRIMARY KEY (tenant_id, version)
);
CREATE TABLE ew.audit_log (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  at timestamptz NOT NULL,
  actor jsonb NOT NULL,
  object text NOT NULL,
  record_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('create', 'update', 'delete', 'restore')),
  before jsonb,
  after jsonb
);
CREATE INDEX audit_log_record ON ew.audit_log (tenant_id, object, record_id, at);
CREATE TABLE ew.outbox (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  type text NOT NULL,
  version integer NOT NULL,
  occurred_at timestamptz NOT NULL,
  actor jsonb NOT NULL,
  payload jsonb NOT NULL,
  published_at timestamptz
);
CREATE INDEX outbox_unpublished ON ew.outbox (occurred_at) WHERE published_at IS NULL;
${['workspace_metadata', 'metadata_versions', 'audit_log', 'outbox'].map(tenantPolicy).join('\n')}
GRANT SELECT, INSERT, UPDATE ON ew.workspace_metadata, ew.metadata_versions, ew.outbox TO ew_app;
GRANT SELECT, INSERT ON ew.audit_log TO ew_app;
`,
  },
  {
    id: '0001_platform_settings',
    sql: `
-- Workspace settings the platform needs. The time zone decides when schedules fire.
ALTER TABLE ew.tenants ADD COLUMN time_zone text NOT NULL DEFAULT 'UTC' CHECK (length(time_zone) BETWEEN 1 AND 64);
GRANT UPDATE (time_zone) ON ew.tenants TO ew_app;
`,
  },
  {
    id: '0002_sequences',
    sql: `
-- Gap-free numbers for sequence fields (ADR 0021): one counter per tenant, field and prefix (the
-- pattern rendered without its number). The row is taken in the writer's transaction, so a
-- rollback gives the number back and two writers never get the same one.
CREATE TABLE ew.sequences (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  field text NOT NULL CHECK (length(field) BETWEEN 1 AND 200),
  prefix text NOT NULL CHECK (length(prefix) <= 200),
  last bigint NOT NULL CHECK (last >= 1),
  PRIMARY KEY (tenant_id, field, prefix)
);
${tenantPolicy('sequences')}
GRANT SELECT, INSERT, UPDATE ON ew.sequences TO ew_app;
`,
  },
];
