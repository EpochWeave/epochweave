import type { Migration } from '@ew/platform/tenancy';

/**
 * The module registry (ADR 0030): platform-wide, not owned by any workspace, so no row-level
 * security; only the registry's own code reads and writes these tables.
 */
export const REGISTRY_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_registry',
    sql: `
-- People the operator names to review modules. Not a workspace role.
CREATE TABLE ew.platform_roles (
  user_id uuid PRIMARY KEY REFERENCES ew.users(id),
  role text NOT NULL CHECK (role IN ('reviewer')),
  granted_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ew.registry_publishers (
  id uuid PRIMARY KEY,
  name text NOT NULL UNIQUE,
  verified boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL REFERENCES ew.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ew.registry_publisher_members (
  publisher_id uuid NOT NULL REFERENCES ew.registry_publishers(id),
  user_id uuid NOT NULL REFERENCES ew.users(id),
  PRIMARY KEY (publisher_id, user_id)
);
-- Public keys a publisher signs packages with.
CREATE TABLE ew.registry_keys (
  key_id text PRIMARY KEY,
  publisher_id uuid NOT NULL REFERENCES ew.registry_publishers(id),
  public_key text NOT NULL,
  added_by uuid NOT NULL REFERENCES ew.users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
-- Publishing tokens, stored as hashes; shown once when made.
CREATE TABLE ew.registry_tokens (
  token_hash text PRIMARY KEY,
  publisher_id uuid NOT NULL REFERENCES ew.registry_publishers(id),
  user_id uuid NOT NULL REFERENCES ew.users(id),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
-- A module key belongs to the first publisher that publishes it.
CREATE TABLE ew.registry_modules (
  key text PRIMARY KEY,
  publisher_id uuid NOT NULL REFERENCES ew.registry_publishers(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Every uploaded version, never changed after upload except its review.
CREATE TABLE ew.registry_versions (
  key text NOT NULL REFERENCES ew.registry_modules(key),
  version text NOT NULL,
  digest text NOT NULL,
  package jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('waiting', 'approved', 'rejected', 'pulled')),
  report jsonb NOT NULL,
  permissions jsonb NOT NULL,
  uploaded_by uuid NOT NULL REFERENCES ew.users(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES ew.users(id),
  reviewed_at timestamptz,
  reason text,
  PRIMARY KEY (key, version)
);
CREATE INDEX registry_versions_status ON ew.registry_versions (status);

GRANT SELECT ON ew.platform_roles TO ew_app;
GRANT SELECT, INSERT, UPDATE ON ew.registry_publishers, ew.registry_keys, ew.registry_tokens, ew.registry_modules TO ew_app;
GRANT SELECT, INSERT, DELETE ON ew.registry_publisher_members TO ew_app;
GRANT SELECT, INSERT ON ew.registry_versions TO ew_app;
GRANT UPDATE (status, package, reviewed_by, reviewed_at, reason) ON ew.registry_versions TO ew_app;
`,
  },
  {
    id: '0002_registry_staff',
    sql: `
-- Reviewers are staff of the operator console now (ADR 0031), not customer accounts.
DROP TABLE ew.platform_roles;
ALTER TABLE ew.registry_publishers DROP CONSTRAINT registry_publishers_created_by_fkey;
ALTER TABLE ew.registry_publishers
  ADD CONSTRAINT registry_publishers_created_by_staff FOREIGN KEY (created_by) REFERENCES ew.staff(id) NOT VALID;
ALTER TABLE ew.registry_versions DROP CONSTRAINT registry_versions_reviewed_by_fkey;
ALTER TABLE ew.registry_versions
  ADD CONSTRAINT registry_versions_reviewed_by_staff FOREIGN KEY (reviewed_by) REFERENCES ew.staff(id) NOT VALID;

ALTER TABLE ew.registry_publishers ADD COLUMN suspended_at timestamptz, ADD COLUMN suspended_reason text;
ALTER TABLE ew.registry_modules ADD COLUMN featured boolean NOT NULL DEFAULT false;

-- Reviewers who vouched for a publisher; two different ones make it verified.
CREATE TABLE ew.registry_endorsements (
  publisher_id uuid NOT NULL REFERENCES ew.registry_publishers(id),
  staff_id uuid NOT NULL REFERENCES ew.staff(id),
  at timestamptz NOT NULL,
  PRIMARY KEY (publisher_id, staff_id)
);
GRANT SELECT ON ew.registry_endorsements TO ew_app;
`,
  },
  {
    id: '0003_registry_connectors',
    sql: `
-- Connectors in the marketplace (ADR 0039). publisher_id is null for EpochWeave's own, written by
-- staff in the console; otherwise the publisher that first uploaded the key.
CREATE TABLE ew.registry_connectors (
  key text PRIMARY KEY,
  publisher_id uuid REFERENCES ew.registry_publishers(id),
  featured boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Every version: staff drafts (changeable until published), uploads waiting for review, and
-- reviewed ones. A test counts only for the digest it ran on.
CREATE TABLE ew.registry_connector_versions (
  key text NOT NULL REFERENCES ew.registry_connectors(key),
  version text NOT NULL,
  digest text NOT NULL,
  package jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'waiting', 'approved', 'rejected', 'pulled')),
  uploaded_by_user uuid REFERENCES ew.users(id),
  uploaded_by_staff uuid REFERENCES ew.staff(id),
  uploaded_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  tested_digest text,
  tested_at timestamptz,
  tested_by uuid REFERENCES ew.staff(id),
  test_result jsonb,
  reviewed_by uuid REFERENCES ew.staff(id),
  reviewed_at timestamptz,
  reason text,
  PRIMARY KEY (key, version)
);
CREATE INDEX registry_connector_versions_status ON ew.registry_connector_versions (status);
-- The platform's OAuth app per connector; the secret is sealed with the platform's secret keys.
CREATE TABLE ew.connector_oauth_apps (
  connector text PRIMARY KEY,
  client_id text NOT NULL,
  client_secret text NOT NULL,
  updated_at timestamptz NOT NULL,
  updated_by uuid REFERENCES ew.staff(id)
);
GRANT SELECT, INSERT ON ew.registry_connectors, ew.registry_connector_versions TO ew_app;
GRANT SELECT ON ew.connector_oauth_apps TO ew_app;
`,
  },
  {
    id: '0004_registry_library',
    sql: `
-- Connector library keys added to the console as drafts (ADR 0042), so a draft staff delete is
-- not added again; digest is what was added, to tell an untouched draft from an edited one.
CREATE TABLE ew.registry_library_seeded (
  key text PRIMARY KEY,
  digest text NOT NULL,
  seeded_at timestamptz NOT NULL
);
`,
  },
  {
    id: '0005_registry_interfaces',
    sql: `
-- Interfaces in the marketplace (ADR 0051): React packages, signed and reviewed like modules.
CREATE TABLE ew.registry_interfaces (
  key text PRIMARY KEY,
  publisher_id uuid NOT NULL REFERENCES ew.registry_publishers(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ew.registry_interface_versions (
  key text NOT NULL REFERENCES ew.registry_interfaces(key),
  version text NOT NULL,
  digest text NOT NULL,
  -- json, not jsonb: needs and choices are shown in the order their developer wrote them.
  package json NOT NULL,
  status text NOT NULL CHECK (status IN ('waiting', 'approved', 'rejected', 'pulled')),
  uploaded_by_user uuid NOT NULL REFERENCES ew.users(id),
  uploaded_at timestamptz NOT NULL,
  reviewed_by uuid REFERENCES ew.staff(id),
  reviewed_at timestamptz,
  reason text,
  PRIMARY KEY (key, version)
);
CREATE INDEX registry_interface_versions_status ON ew.registry_interface_versions (status);
GRANT SELECT, INSERT ON ew.registry_interfaces, ew.registry_interface_versions TO ew_app;
`,
  },
];
