#!/usr/bin/env bash
# Scheduled backups for the production stack (WP-45), run by the backup container.
#   backup-loop.sh loop   every day at BACKUP_AT (in TZ), forever
#   backup-loop.sh once   one backup now
# Each run: backup.sh into BACKUP_DIR, delete copies older than BACKUP_KEEP_DAYS, copy new files
# to BACKUP_REMOTE with rclone when set, and warn when the disk is over DISK_ALERT_PERCENT full.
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

once() {
  local file
  file="$dir/ew-$(date +%Y-%m-%d-%H%M).dump"
  mkdir -p "$dir"
  ping /start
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
