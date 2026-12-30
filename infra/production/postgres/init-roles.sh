#!/bin/bash
# Makes the database logins and databases. It runs when the database volume is first created, and can
# be run again: what is there stays, and passwords become the ones in .env. After an upgrade that adds
# a login:  docker compose -f infra/production/compose.yml exec postgres bash /docker-entrypoint-initdb.d/10-roles.sh
# The superuser (postgres) is used only here, for backups and for restores. The services connect as:
#   ew_owner    owns the tables, runs migrations, makes and changes the tables of workspaces. Only the
#               schema service has it. BYPASSRLS, because workspace tables force row-level security on
#               their owner too.
#   ew_system   the API and the worker, for work that spans workspaces: events, schedules, files,
#               invitations. BYPASSRLS, but only on the platform's own tables that such work needs. It
#               reaches no workspace's records and changes no table.
#   ew_console  the same for the console, with the staff's tables.
#   ew_app      everything done for a person or a workspace. No BYPASSRLS: row-level security always applies.
#   ew_openfga  owns the permission store's own database, and nothing else.
set -euo pipefail
psql -v ON_ERROR_STOP=1 --quiet --username "${POSTGRES_USER:-postgres}" --dbname postgres \
  -v owner_pw="$EW_OWNER_PASSWORD" -v app_pw="$EW_APP_PASSWORD" -v system_pw="$EW_SYSTEM_PASSWORD" \
  -v console_pw="$EW_CONSOLE_PASSWORD" -v openfga_pw="$EW_OPENFGA_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE %I', login) FROM unnest(ARRAY['ew_owner', 'ew_app', 'ew_system', 'ew_console', 'ew_openfga']) AS login
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = login) \gexec
ALTER ROLE ew_owner LOGIN PASSWORD :'owner_pw' NOSUPERUSER BYPASSRLS NOCREATEROLE NOCREATEDB;
ALTER ROLE ew_system LOGIN PASSWORD :'system_pw' NOSUPERUSER BYPASSRLS NOCREATEROLE NOCREATEDB;
ALTER ROLE ew_console LOGIN PASSWORD :'console_pw' NOSUPERUSER BYPASSRLS NOCREATEROLE NOCREATEDB;
ALTER ROLE ew_app LOGIN PASSWORD :'app_pw' NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;
ALTER ROLE ew_openfga LOGIN PASSWORD :'openfga_pw' NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;
SELECT 'CREATE DATABASE epochweave OWNER ew_owner' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'epochweave') \gexec
SELECT 'CREATE DATABASE openfga OWNER ew_openfga' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'openfga') \gexec
GRANT CONNECT ON DATABASE epochweave TO ew_app, ew_system, ew_console;
REVOKE CONNECT ON DATABASE epochweave, openfga FROM PUBLIC;
ALTER DATABASE openfga OWNER TO ew_openfga;
\connect epochweave
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
\connect openfga
SELECT format('ALTER %s %I.%I OWNER TO ew_openfga', CASE c.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' ELSE 'TABLE' END, n.nspname, c.relname)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_roles r ON r.oid = c.relowner
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'S') AND r.rolname = 'ew_owner'
    -- A sequence made with its column follows the table.
    AND NOT (c.relkind = 'S' AND EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('a', 'i') AND d.refobjsubid > 0)) \gexec
SQL
