#!/usr/bin/env bash
# Restore a backup made by backup.sh into an empty database, in one transaction: either all of it
# lands or none does. The roles it grants to (the owner login and ew_app) must exist first. Run it as
# the database superuser, for the same reason as backup.sh. Every permission change is then queued
# again: OpenFGA is not in the backup, and the worker rebuilds an empty one from this log.
#   tools/ops/restore.sh <file> <empty-database-url>
set -euo pipefail
file="${1:?backup file}"
url="${2:?target database url}"
if [ -f "$file.sha256" ]; then
  [ "$(sha256sum "$file" | awk '{print $1}')" = "$(cat "$file.sha256")" ] || { echo "restore: checksum does not match $file.sha256" >&2; exit 1; }
fi
pg_restore --exit-on-error --single-transaction --dbname="$url" "$file"
psql -v ON_ERROR_STOP=1 -qX -d "$url" -c 'UPDATE ew.authz_changes SET applied_at = NULL, attempts = 0'
echo "restore: $file into $(echo "$url" | sed -E 's#://[^@]*@#://***@#')"
