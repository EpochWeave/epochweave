import type { Migration } from '@ew/platform/tenancy';

/**
 * Identity tables. Users, sessions and memberships are global (a person can belong to many
 * workspaces); the identity service enforces who may see and change them. Invitations belong to
 * one workspace and sit under row-level security.
 */
export const IDENTITY_MIGRATIONS: readonly Migration[] = [
  {
    id: '0002_identity',
    sql: `
CREATE TABLE ew.users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  password_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  disabled_at timestamptz
);
CREATE TABLE ew.memberships (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  user_id uuid NOT NULL REFERENCES ew.users(id),
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);
CREATE INDEX memberships_user ON ew.memberships (user_id);
CREATE TABLE ew.sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES ew.users(id),
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX sessions_user ON ew.sessions (user_id);
CREATE TABLE ew.invitations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  email text NOT NULL CHECK (email = lower(email)),
  role text NOT NULL CHECK (role IN ('admin', 'member', 'viewer')),
  token_hash text NOT NULL UNIQUE,
  invited_by uuid NOT NULL REFERENCES ew.users(id),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz
);
ALTER TABLE ew.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.invitations
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
-- Accepting an invitation happens before the tenant is known: look it up by token only.
CREATE FUNCTION ew.invitation_by_token(p_token_hash text)
RETURNS TABLE (id uuid, tenant_id uuid, email text, role text, expires_at timestamptz, accepted_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ew, pg_temp AS
$$ SELECT id, tenant_id, email, role, expires_at, accepted_at FROM ew.invitations WHERE token_hash = p_token_hash $$;
REVOKE ALL ON FUNCTION ew.invitation_by_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ew.invitation_by_token(text) TO ew_app;
GRANT SELECT, INSERT, UPDATE ON ew.users, ew.sessions TO ew_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.memberships TO ew_app;
GRANT SELECT, INSERT, UPDATE ON ew.invitations TO ew_app;
`,
  },
  {
    id: '0002_identity_agents',
    sql: `
-- An agent is a named credential a person creates for AI clients (MCP) and automations. It acts on
-- behalf of that person and holds its own role; access control allows it only what both allow.
CREATE TABLE ew.agents (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  user_id uuid NOT NULL REFERENCES ew.users(id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  role text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX agents_tenant_user ON ew.agents (tenant_id, user_id);
GRANT SELECT, INSERT, UPDATE ON ew.agents TO ew_app;
`,
  },
  {
    id: '0003_identity_preferences',
    sql: `
-- A person's preferences (ADR 0025): how things look to them, in every workspace they belong to.
CREATE TABLE ew.user_preferences (
  user_id uuid PRIMARY KEY REFERENCES ew.users(id),
  prefs jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON ew.user_preferences TO ew_app;
`,
  },
  {
    id: '0004_identity_security',
    sql: `
-- Account security (ADR 0027). Every token is stored only as its SHA-256 hash.
CREATE TABLE ew.password_resets (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES ew.users(id),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX password_resets_user ON ew.password_resets (user_id);
-- Two-factor sign-in: the sealed TOTP secret (pending until confirmed), the last step accepted (a
-- code works once) and recovery codes as hashes.
CREATE TABLE ew.user_mfa (
  user_id uuid PRIMARY KEY REFERENCES ew.users(id),
  secret_sealed text NOT NULL,
  enabled_at timestamptz,
  last_step bigint NOT NULL DEFAULT 0,
  recovery_hashes text[] NOT NULL DEFAULT '{}'
);
CREATE TABLE ew.mfa_challenges (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES ew.users(id),
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0
);
-- Accounts at sign-on providers, by the provider's subject.
CREATE TABLE ew.user_identities (
  provider text NOT NULL CHECK (length(provider) BETWEEN 1 AND 40),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  user_id uuid NOT NULL REFERENCES ew.users(id),
  email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, subject)
);
CREATE INDEX user_identities_user ON ew.user_identities (user_id);
-- A sign-on in progress: state, nonce and PKCE verifier, for ten minutes.
CREATE TABLE ew.oidc_states (
  state_hash text PRIMARY KEY,
  provider text NOT NULL,
  nonce text NOT NULL,
  verifier text NOT NULL,
  return_to text,
  expires_at timestamptz NOT NULL
);
ALTER TABLE ew.sessions ADD COLUMN IF NOT EXISTS user_agent text;
ALTER TABLE ew.sessions ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.password_resets, ew.user_mfa, ew.mfa_challenges, ew.user_identities, ew.oidc_states TO ew_app;
GRANT UPDATE (display_name, password_hash) ON ew.users TO ew_app;
`,
  },
  {
    id: '0005_identity_sign_in_lockout',
    sql: `
-- Repeated wrong passwords lock password sign-in to an account for a while, whichever addresses
-- the guesses come from (ADR 0032). Single sign-on and password reset are not affected.
ALTER TABLE ew.users ADD COLUMN failed_sign_ins integer NOT NULL DEFAULT 0 CHECK (failed_sign_ins >= 0);
ALTER TABLE ew.users ADD COLUMN sign_in_locked_until timestamptz;
GRANT UPDATE (failed_sign_ins, sign_in_locked_until) ON ew.users TO ew_app;
`,
  },
];
