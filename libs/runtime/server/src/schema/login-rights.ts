import type { Migration } from '@ew/platform/tenancy';

/**
 * What the two logins that see past row-level security may touch (ADR 0052): the platform's own
 * tables that their work needs, one by one. Neither can use a workspace's schema, where its records
 * are, or change a table. A new table that such work needs is granted in the migration that makes it.
 */
export const LOGIN_RIGHTS_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_login_rights',
    sql: `
DO $$ BEGIN
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('ew_system', 'ew_console')) < 2 THEN
    RAISE EXCEPTION 'The logins ew_system and ew_console are missing. Make them first: docs/operations/hosting.md, "Database logins"';
  END IF;
END $$;
GRANT USAGE ON SCHEMA ew TO ew_system, ew_console;
GRANT SELECT ON public.ew_schema_migrations TO ew_system, ew_console;

-- Events, permission changes, schedules, runs, files, recalculations, sample data, rates and deletions
-- that wait in any workspace: the API and the worker, and the console, which runs the same platform.
GRANT SELECT ON ew.tenants, ew.sandboxes, ew.users, ew.workspace_metadata, ew.metadata_versions, ew.workflow_trigger_sync
  TO ew_system, ew_console;
GRANT UPDATE (deletion_requested_at, deletion_due_at, deletion_requested_by) ON ew.tenants TO ew_system, ew_console;
GRANT SELECT, UPDATE ON ew.outbox, ew.authz_changes, ew.workflow_runs, ew.workflow_schedules, ew.workflow_connector_triggers,
  ew.recalculations, ew.sample_requests TO ew_system, ew_console;
GRANT INSERT ON ew.workflow_runs, ew.recalculations TO ew_system, ew_console;
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.event_failures TO ew_system, ew_console;
GRANT SELECT, UPDATE, DELETE ON ew.files TO ew_system, ew_console;
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.file_removals TO ew_system, ew_console;
GRANT SELECT, INSERT, UPDATE ON ew.exchange_rates TO ew_system, ew_console;
GRANT SELECT ON ew.platform_switches, ew.workspace_switches, ew.announcements, ew.connector_oauth_apps,
  ew.registry_publishers, ew.registry_keys, ew.registry_connectors, ew.registry_connector_versions, ew.registry_library_seeded
  TO ew_system, ew_console;
-- A deletion that comes due is written in the staff's log, which nobody can change.
GRANT INSERT ON ew.staff_log TO ew_system;
GRANT USAGE ON SEQUENCE ew.staff_log_seq_seq TO ew_system, ew_console;

-- The staff's own work.
GRANT SELECT, INSERT, UPDATE ON ew.staff, ew.staff_challenges, ew.staff_invites, ew.staff_sessions TO ew_console;
GRANT SELECT, INSERT ON ew.staff_log, ew.workspace_notes TO ew_console;
GRANT SELECT, INSERT, UPDATE ON ew.support_grants, ew.announcements TO ew_console;
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.platform_switches, ew.workspace_switches TO ew_console;
GRANT UPDATE (suspended_at, suspended_reason) ON ew.tenants TO ew_console;
GRANT SELECT, UPDATE ON ew.memberships, ew.users, ew.sessions TO ew_console;
GRANT SELECT ON ew.user_identities TO ew_console;
GRANT INSERT ON ew.authz_changes TO ew_console;
GRANT USAGE ON SEQUENCE ew.authz_changes_id_seq TO ew_console;
GRANT SELECT, DELETE ON ew.user_mfa, ew.mfa_challenges TO ew_console;
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.connector_oauth_apps, ew.registry_connectors, ew.registry_connector_versions,
  ew.registry_library_seeded TO ew_console;
GRANT SELECT, INSERT, UPDATE ON ew.registry_publishers, ew.registry_keys, ew.registry_modules, ew.registry_versions,
  ew.registry_endorsements, ew.registry_interfaces, ew.registry_interface_versions TO ew_console;
GRANT SELECT, INSERT, DELETE ON ew.registry_publisher_members, ew.registry_endorsements TO ew_console;
GRANT SELECT ON ew.registry_tokens TO ew_console;
`,
  },
  {
    // Delivered events are deleted once they are old (ADR 0064).
    id: '0002_housekeeping_rights',
    sql: `
GRANT DELETE ON ew.outbox TO ew_system;
GRANT SELECT, DELETE ON ew.inbox, ew.workflow_deliveries TO ew_system;
`,
  },
];
