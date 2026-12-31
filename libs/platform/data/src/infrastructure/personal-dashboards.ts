import type { Migration } from '@ew/platform/tenancy';

/** The table that dashboards of one person were kept in. Nothing reads it: a report is what people pin now (ADR 0068). */
export const PERSONAL_DASHBOARDS_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_personal_dashboards',
    sql: `
CREATE TABLE ew.personal_dashboards (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  props jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX personal_dashboards_owner ON ew.personal_dashboards (tenant_id, user_id);
ALTER TABLE ew.personal_dashboards ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.personal_dashboards FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.personal_dashboards
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.personal_dashboards TO ew_app;
`,
  },
];
