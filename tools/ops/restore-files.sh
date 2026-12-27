#!/usr/bin/env bash
# Bring back the files a restored database names and storage no longer has, from the off-site mirror
# made by backup-loop.sh. Nothing in storage is deleted or replaced, so it can be run again.
#   tools/ops/restore-files.sh <name of the backup> <database-url>
# Uses FILES_REMOTE and BACKUP_REMOTE, and connects as the superuser, like backup-loop.sh.
set -euo pipefail
name="${1:?name of the backup, such as ew-2027-01-15-0230.dump}"
url="${2:?database url}"
: "${FILES_REMOTE:?}"
[ -n "${BACKUP_REMOTE:-}" ] || { echo "restore: no off-site copies (BACKUP_REMOTE is not set), so files stay as they are" >&2; exit 0; }
export LC_ALL=C
stamp="${name#ew-}"
stamp="${stamp%.dump}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

psql -v ON_ERROR_STOP=1 -qtAX -d "$url" > "$work/named" <<'SQL'
SELECT tenant_id || '/' || id || '/original' FROM ew.files WHERE type IS NOT NULL AND copy_from IS NULL
UNION ALL
SELECT tenant_id || '/' || id || '/preview' FROM ew.files WHERE type LIKE 'image/%' AND status = 'ready' AND copy_from IS NULL
SQL
sort -o "$work/named" "$work/named"
missing() {
  rclone lsf -R --files-only --fast-list "$FILES_REMOTE" | sort > "$work/there"
  comm -23 "$work/named" "$work/there" > "$work/missing"
}

missing
wanted=$(wc -l < "$work/missing")
if [ "$wanted" -gt 0 ]; then
  rclone copy "$BACKUP_REMOTE/files" "$FILES_REMOTE" --files-from-raw "$work/missing" --ignore-existing
  # Files deleted since this backup was made.
  for day in $(rclone lsf --dirs-only "$BACKUP_REMOTE/files-deleted" 2>/dev/null || true); do
    [[ "${day%/}" < "$stamp" ]] || rclone copy "$BACKUP_REMOTE/files-deleted/${day%/}" "$FILES_REMOTE" --files-from-raw "$work/missing" --ignore-existing
  done
  missing
fi
left=$(wc -l < "$work/missing")
echo "restore: $((wanted - left)) files brought back"
if [ "$left" -gt 0 ]; then
  echo "restore: $left files are in neither storage nor the off-site copy:" >&2
  head -20 "$work/missing" >&2
fi
