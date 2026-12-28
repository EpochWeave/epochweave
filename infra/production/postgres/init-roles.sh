#!/bin/bash
# Runs once, when the database volume is first created. The superuser (postgres) is used only for
# backups and restores; the services connect as:
#   ew_owner  owns the schema, runs migrations and does the work that spans workspaces: publishing
#             events, schedules, files, invitations, the console. Not a superuser, but with BYPASSRLS:
#             workspace tables force row-level security on their owner too, so without it those
#             queries find no rows and raise no error.
#   ew_app    the runtime login, without BYPASSRLS, so row-level security always applies
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v owner_pw="$EW_OWNER_PASSWORD" -v app_pw="$EW_APP_PASSWORD" <<'SQL'
CREATE ROLE ew_owner LOGIN PASSWORD :'owner_pw' NOSUPERUSER BYPASSRLS NOCREATEROLE NOCREATEDB;
CREATE ROLE ew_app LOGIN PASSWORD :'app_pw' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE DATABASE epochweave OWNER ew_owner;
CREATE DATABASE openfga OWNER ew_owner;
GRANT CONNECT ON DATABASE epochweave TO ew_app;
\connect epochweave
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
