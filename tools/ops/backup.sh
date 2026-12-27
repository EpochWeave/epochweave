#!/usr/bin/env bash
# Full backup of one EpochWeave database: every schema (platform tables and one per workspace),
# with grants, row-level security policies and triggers. Writes <file> and <file>.sha256.
#   tools/ops/backup.sh <database-url> <file>
# Run as the database superuser (or a login with BYPASSRLS): workspace tables force row-level
# security, so any other login cannot read them in full. Use a pg_dump at least as new as the server.
set -euo pipefail
url="${1:?database url}"
file="${2:?output file}"
pg_dump --format=custom --compress=6 --file="$file" --dbname="$url"
sha256sum "$file" | awk '{print $1}' > "$file.sha256"
echo "backup: $file ($(du -h "$file" | cut -f1)), sha256 $(cat "$file.sha256")"
