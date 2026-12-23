import type { Migration } from '@ew/platform/tenancy';

/**
 * Roles are workspace data under row-level security. Memberships and invitations refer to them.
 * Relationship changes for OpenFGA are written to `ew.authz_changes` in the same transaction as
 * the data they follow, and applied to OpenFGA afterwards in order (a transactional outbox), so
 * Postgres and OpenFGA never disagree for long and a failed write is retried.
 */
export const AUTHZ_MIGRATIONS: readonly Migration[] = [
  {
    id: '0004_authz',
    sql: `
CREATE TABLE ew.roles (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,39}$'),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  grants jsonb NOT NULL,
  system boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, key)
);
ALTER TABLE ew.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.roles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.roles
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.roles TO ew_app;

-- Role names are the workspace's own now.
ALTER TABLE ew.memberships DROP CONSTRAINT IF EXISTS memberships_role_check;
ALTER TABLE ew.invitations DROP CONSTRAINT IF EXISTS invitations_role_check;
ALTER TABLE ew.memberships ADD CONSTRAINT memberships_role_fk
  FOREIGN KEY (tenant_id, role) REFERENCES ew.roles (tenant_id, key) ON UPDATE CASCADE;
-- Only revoked agents can still name a removed role (removeRole checks active ones).
ALTER TABLE ew.agents ADD CONSTRAINT agents_role_fk
  FOREIGN KEY (tenant_id, role) REFERENCES ew.roles (tenant_id, key) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE ew.invitations ADD CONSTRAINT invitations_role_fk
  FOREIGN KEY (tenant_id, role) REFERENCES ew.roles (tenant_id, key) ON UPDATE CASCADE ON DELETE CASCADE;

CREATE TABLE ew.authz_changes (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  writes jsonb NOT NULL DEFAULT '[]',
  deletes jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  last_error text
);
CREATE INDEX authz_changes_pending ON ew.authz_changes (id) WHERE applied_at IS NULL;
-- The runtime role may only append; applying is a system process on the owner pool.
GRANT INSERT ON ew.authz_changes TO ew_app;
GRANT USAGE ON SEQUENCE ew.authz_changes_id_seq TO ew_app;
`,
  },
];
