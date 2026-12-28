#!/usr/bin/env bash
# Scheduled backups for the production stack (WP-45), run by the backup container.
#   backup-loop.sh loop   every day at BACKUP_AT (in TZ), forever
#   backup-loop.sh once   one backup now
# Each run: backup.sh into BACKUP_DIR, delete copies older than BACKUP_KEEP_DAYS, copy new files
# to BACKUP_REMOTE with rclone when set, and warn when the disk is over DISK_ALERT_PERCENT full.
# FILES_REMOTE (the bucket with the files of records) is mirrored to BACKUP_REMOTE/files. Files that
# were deleted or replaced since the last run move to BACKUP_REMOTE/files-deleted/<time of the run>,
# and stay as long as the backups that may name them.
# With BACKUP_PING_URL (a healthchecks.io-style check) it reports start, success and failure, so a
# missed or failed backup sends an alert. Connects with the libpq PG* settings, as the superuser:
# workspace tables force row-level security, which only a superuser's dump reads in full.
set -uo pipefail
dir="${BACKUP_DIR:-/backups}"
keep="${BACKUP_KEEP_DAYS:-60}"
at="${BACKUP_AT:-02:30}"
full="${DISK_ALERT_PERCENT:-85}"
db="${PGDATABASE:-epochweave}"

ping() {
  if [ -n "${BACKUP_PING_URL:-}" ]; then curl -fsS -m 10 --retry 3 -o /dev/null "${BACKUP_PING_URL}${1}" || true; fi
}

# Uploads that were not checked yet are left out. Files are compared by the checksums storage lists.
rclone_files() { rclone "$@" --checksum --fast-list --exclude '/*/*/upload'; }

mirror_files() {
  local stamp="$1" oldest day
  rclone_files sync "$FILES_REMOTE" "$BACKUP_REMOTE/files" --backup-dir "$BACKUP_REMOTE/files-deleted/$stamp" || return 1
  oldest=$(date -d "$keep days ago" +%Y-%m-%d-%H%M)
  # There is no such folder until the first file is deleted.
  for day in $(rclone lsf --dirs-only "$BACKUP_REMOTE/files-deleted" 2>/dev/null); do
    if [[ "${day%/}" < "$oldest" ]]; then rclone purge "$BACKUP_REMOTE/files-deleted/${day%/}" || return 1; fi
  done
}

once() {
  local file stamp files=""
  stamp=$(date +%Y-%m-%d-%H%M)
  file="$dir/ew-$stamp.dump"
  if [ -n "${FILES_REMOTE:-}" ] && [ -n "${BACKUP_REMOTE:-}" ]; then files=1; fi
  mkdir -p "$dir"
  ping /start
  # New files first: one that is deleted while the database is copied is then in the mirror already.
  if [ -n "$files" ] && ! rclone_files copy "$FILES_REMOTE" "$BACKUP_REMOTE/files"; then
    echo "backup: copying files to $BACKUP_REMOTE FAILED" >&2
    ping /fail
    return 1
  fi
  if ! "$(dirname "$0")/backup.sh" "postgresql:///$db" "$file"; then
    echo "backup: FAILED" >&2
    ping /fail
    return 1
  fi
  find "$dir" -name 'ew-*.dump*' -type f -mtime +"$keep" -delete
  if [ -n "${BACKUP_REMOTE:-}" ]; then
    if ! rclone copy "$dir" "$BACKUP_REMOTE" --include 'ew-*.dump*' --max-age 48h; then
      echo "backup: off-site copy to $BACKUP_REMOTE FAILED" >&2
      ping /fail
      return 1
    fi
    echo "backup: copied to $BACKUP_REMOTE"
  fi
  if [ -n "$files" ]; then
    if ! mirror_files "$stamp"; then
      echo "backup: mirroring files to $BACKUP_REMOTE FAILED" >&2
      ping /fail
      return 1
    fi
    echo "backup: files mirrored to $BACKUP_REMOTE/files"
  elif [ -n "${FILES_REMOTE:-}" ]; then
    echo "backup: files are NOT backed up: set BACKUP_REMOTE" >&2
  fi
  local used
  used=$(df -P "$dir" | awk 'NR==2 {gsub("%", "", $5); print $5}')
  if [ "$used" -ge "$full" ]; then
    echo "backup: disk is ${used}% full" >&2
    ping /fail
    return 1
  fi
  ping ""
}

case "${1:-loop}" in
  once) once ;;
  loop)
    echo "backup: every day at $at ($(date +%Z)), keeping $keep days in $dir"
    while true; do
      now=$(date +%s)
      next=$(date -d "today $at" +%s)
      [ "$next" -le "$now" ] && next=$(date -d "tomorrow $at" +%s)
      sleep $((next - now))
      once || true
    done
    ;;
  *) echo "usage: backup-loop.sh loop|once" >&2; exit 2 ;;
esac
