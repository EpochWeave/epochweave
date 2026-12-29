-- Runs once when the local Postgres volume is created.
-- ew_owner: owns tables and runs migrations and metadata DDL.
-- ew_system, ew_console: the API and worker, and the console, for work that spans workspaces. Past RLS,
--           on the platform's own tables only (ADR 0052).
-- ew_app:   runtime role for api/worker. Not an owner, no BYPASSRLS, so RLS always applies.
CREATE ROLE ew_app LOGIN PASSWORD 'ew_app_dev' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE ROLE ew_system LOGIN PASSWORD 'ew_system_dev' NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE ROLE ew_console LOGIN PASSWORD 'ew_console_dev' NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE ROLE powersync_role WITH REPLICATION BYPASSRLS LOGIN PASSWORD 'powersync_dev';

CREATE DATABASE epochweave_test OWNER ew_owner;
CREATE DATABASE openfga OWNER ew_owner;
CREATE DATABASE powersync_storage OWNER ew_owner;

GRANT CONNECT ON DATABASE epochweave TO ew_app, ew_system, ew_console;
GRANT CONNECT ON DATABASE epochweave_test TO ew_app, ew_system, ew_console;
GRANT CONNECT ON DATABASE epochweave TO powersync_role;

\connect epochweave
CREATE PUBLICATION powersync FOR ALL TABLES;
