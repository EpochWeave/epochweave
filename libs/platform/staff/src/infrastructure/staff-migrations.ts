import type { Migration } from '@ew/platform/tenancy';

/**
 * Staff tables (ADR 0031). Staff, their sessions and the action log are platform-wide and read
 * only by the console's own code through the owner connection; ew_app gets nothing on them. Support
 * grants belong to a workspace, so they carry row-level security for the customer's side.
 */
export const STAFF_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_staff',
    sql: `
CREATE TABLE ew.staff (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  roles text[] NOT NULL CHECK (cardinality(roles) > 0 AND roles <@ ARRAY['owner', 'reviewer', 'support', 'operations']),
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'suspended')),
  password_hash text,
  totp_sealed text,
  totp_enabled_at timestamptz,
  totp_last_step bigint NOT NULL DEFAULT 0,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_by uuid REFERENCES ew.staff(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sign_in_at timestamptz
);

-- One-time links to set a password and enrol two-factor (a new member, or after a reset).
CREATE TABLE ew.staff_invites (
  token_hash text PRIMARY KEY,
  staff_id uuid NOT NULL REFERENCES ew.staff(id),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

-- The second step of sign-in: the password was right, the code is still to come.
CREATE TABLE ew.staff_challenges (
  token_hash text PRIMARY KEY,
  staff_id uuid NOT NULL REFERENCES ew.staff(id),
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  used_at timestamptz
);

CREATE TABLE ew.staff_sessions (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  staff_id uuid NOT NULL REFERENCES ew.staff(id),
  created_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  ended_at timestamptz,
  ip text,
  user_agent text
);
CREATE INDEX staff_sessions_staff ON ew.staff_sessions (staff_id);

-- Every staff write, and every read inside a workspace. Append-only and hash-chained.
CREATE TABLE ew.staff_log (
  seq bigserial PRIMARY KEY,
  at timestamptz NOT NULL,
  staff_id uuid REFERENCES ew.staff(id),
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  tenant_id uuid REFERENCES ew.tenants(id),
  reason text NOT NULL,
  detail jsonb NOT NULL,
  ip text,
  prev_hash text NOT NULL,
  hash text NOT NULL UNIQUE
);
CREATE INDEX staff_log_staff ON ew.staff_log (staff_id, seq);
CREATE INDEX staff_log_tenant ON ew.staff_log (tenant_id, seq);
CREATE FUNCTION ew.staff_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the staff action log is append-only';
END $$;
CREATE TRIGGER staff_log_append_only BEFORE UPDATE OR DELETE ON ew.staff_log
  FOR EACH ROW EXECUTE FUNCTION ew.staff_log_append_only();
CREATE TRIGGER staff_log_no_truncate BEFORE TRUNCATE ON ew.staff_log
  FOR EACH STATEMENT EXECUTE FUNCTION ew.staff_log_append_only();

CREATE TABLE ew.support_grants (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  staff_id uuid NOT NULL REFERENCES ew.staff(id),
  -- Shown to the workspace's owners, who cannot read the staff table.
  staff_name text NOT NULL,
  reason text NOT NULL,
  hours integer NOT NULL CHECK (hours IN (1, 24, 72)),
  status text NOT NULL CHECK (status IN ('requested', 'approved', 'declined', 'ended', 'expired')),
  requested_at timestamptz NOT NULL,
  decided_by uuid REFERENCES ew.users(id),
  decided_at timestamptz,
  expires_at timestamptz,
  ended_at timestamptz
);
CREATE INDEX support_grants_tenant ON ew.support_grants (tenant_id, requested_at DESC);
ALTER TABLE ew.support_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.support_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.support_grants
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT ON ew.support_grants TO ew_app;
GRANT UPDATE (status, decided_by, decided_at, expires_at, ended_at) ON ew.support_grants TO ew_app;

-- The workspace's owners read what staff did in their workspace, and who did it, nothing more.
CREATE FUNCTION ew.staff_log_for_workspace(max_rows integer)
RETURNS TABLE (at timestamptz, staff_name text, action text, target_type text, target_id text, reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ew, pg_temp AS $$
  SELECT l.at, s.name, l.action, l.target_type, l.target_id, l.reason
  FROM ew.staff_log l LEFT JOIN ew.staff s ON s.id = l.staff_id
  WHERE l.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  ORDER BY l.seq DESC LIMIT least(max_rows, 500)
$$;
REVOKE ALL ON FUNCTION ew.staff_log_for_workspace(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ew.staff_log_for_workspace(integer) TO ew_app;
`,
  },
  {
    id: '0002_staff_log_error_code',
    sql: `
-- The same refusal as the record history's, so deleting a workspace keeps these rows as evidence
-- (ADR 0034) instead of failing.
CREATE OR REPLACE FUNCTION ew.staff_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the staff action log is append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
`,
  },
];
