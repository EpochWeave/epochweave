#!/usr/bin/env bash
# Restore a backup on this server and switch the services to it:
#   infra/production/restore.sh ew-YYYY-MM-DD-HHMM.dump
# The file must be in the backups folder, with its .sha256 beside it. The current database is kept
# under another name, so this can be undone. Permissions are rebuilt from the restored database, and
# files it names that were deleted since come back from the off-site copy.
set -euo pipefail
name="${1:?name of a backup in the backups folder}"
export COMPOSE_FILE="${COMPOSE_FILE:-$(cd "$(dirname "$0")" && pwd)/compose.yml}"
kept="epochweave_before_$(date -u +%Y%m%d%H%M%S)"
sql() { docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d "${2:-postgres}" -qtAc "$1"; }

sql 'DROP DATABASE IF EXISTS restored'
sql 'CREATE DATABASE restored OWNER ew_owner'
sql 'GRANT CONNECT ON DATABASE restored TO ew_app, ew_system, ew_console'
docker compose exec -T backup /opt/ew/restore.sh "/backups/$name" postgresql:///restored
docker compose exec -T backup /opt/ew/restore-files.sh "$name" postgresql:///restored

docker compose stop api worker admin-api schema openfga
sql "ALTER DATABASE epochweave RENAME TO $kept"
sql 'ALTER DATABASE restored RENAME TO epochweave'
sql 'DROP DATABASE openfga'
sql 'CREATE DATABASE openfga OWNER ew_openfga'

# Permissions are replayed in order, so nobody may sign in until the last change is applied.
docker compose up -d --wait worker
for _ in $(seq 1 900); do
  waiting=$(sql 'SELECT count(*) FROM ew.authz_changes WHERE applied_at IS NULL' epochweave)
  [ "$waiting" = 0 ] && break
  sleep 2
done
[ "$waiting" = 0 ] || { echo "restore: $waiting permission changes still waiting; see: docker compose logs worker" >&2; exit 1; }

docker compose up -d --wait
echo "restore: running on $name; the database before it is kept as $kept"
