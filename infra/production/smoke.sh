#!/usr/bin/env bash
# Builds the production images, starts the whole stack on this machine, and uses it as people would:
# HTTPS, security headers, health, sign-up, joining by invitation, the console owner, a file in
# storage, then a backup restored into a fresh database with an empty permission store, with a file
# that was deleted since. Everything it makes is thrown away.
#   infra/production/smoke.sh
# Needs Docker with Compose, Node, OpenSSL, and ports 80, 443 and 8333 free. CI runs it (images.yml).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
export COMPOSE_FILE="$here/compose.yml:$here/smoke-storage.yml" COMPOSE_PROJECT_NAME=epochweave-smoke COMPOSE_ENV_FILES="$work/env"

finish() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    docker compose ps -a || true
    docker compose logs --no-color --tail 80 || true
  fi
  docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  # The backup container writes its files as root.
  docker run --rm -v "$work:/work" --entrypoint rm epochweave/backup:smoke -rf /work/backups >/dev/null 2>&1 || true
  rm -rf "$work"
  exit "$status"
}
trap finish EXIT

random() { openssl rand -hex 20; }
storage_secret=$(random)
# Names under .localhost get certificates from Caddy's own authority, so nothing leaves the machine.
cat > "$work/env" <<ENV
APP_DOMAIN=app.localhost
CONSOLE_DOMAIN=console.localhost
CONSOLE_ALLOWED_IPS=172.16.0.0/12,192.168.0.0/16
ACME_EMAIL=smoke@example.test
POSTGRES_PASSWORD=$(random)
EW_OWNER_PASSWORD=$(random)
EW_APP_PASSWORD=$(random)
EW_SYSTEM_PASSWORD=$(random)
EW_CONSOLE_PASSWORD=$(random)
EW_OPENFGA_PASSWORD=$(random)
SCHEMA_TOKEN=$(random)
OPENFGA_TOKEN=$(random)
SECRETS_KEYS=k1:$(openssl rand -base64 32)
SMTP_URL=smtp://127.0.0.1:2525
MAIL_FROM=EpochWeave <smoke@example.test>
METRICS_TOKEN=
FILES_ENDPOINT=http://storage:8333
FILES_BUCKET=files
FILES_ACCESS_KEY_ID=smoke
FILES_SECRET_ACCESS_KEY=$storage_secret
BACKUP_REMOTE=offsite:offsite/smoke
RCLONE_ENDPOINT=http://storage:8333
RCLONE_ACCESS_KEY_ID=smoke
RCLONE_SECRET_ACCESS_KEY=$storage_secret
BACKUP_HOST_DIR=$work/backups
EW_VERSION=smoke
ENV

step() { printf '\n== %s\n' "$1"; }
check() { SMOKE_DIR="$work" node "$here/smoke.mjs" "$@"; }

# The worker relays every event. A login that cannot see them leaves them waiting without an error.
events_published() {
  local seen='' until=$((SECONDS + 30))
  while [ "$SECONDS" -lt "$until" ]; do
    seen="$(docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d epochweave -qtAc \
      'SELECT count(*), count(*) FILTER (WHERE published_at IS NULL) FROM ew.outbox')"
    case "$seen" in
      '0|0') ;;
      *'|0') echo "ok: the worker published all ${seen%|0} events"; return ;;
    esac
    sleep 1
  done
  echo "smoke: events in ew.outbox, and how many still wait after 30 seconds: $seen" >&2
  return 1
}

step 'Build the images and start the stack'
docker compose up -d --build --wait --wait-timeout 300
docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt "$work/ca.crt"

step 'Use the app and the console'
link="$(docker compose exec -T admin-api node dist/apps/admin-api/create-owner.mjs --email=owner@example.test --name='Smoke Owner' | grep '^https://')"
CONSOLE_INVITE="$link" check use
events_published

# Only the schema service holds the owner's password; nobody else's login reaches a record or a table.
owner_password="$(sed -n 's/^EW_OWNER_PASSWORD=//p' "$work/env")"
for service in api worker admin-api openfga; do
  if docker inspect "$(docker compose ps -q "$service")" --format '{{json .Config.Env}}' | grep -q "$owner_password"; then
    echo "smoke: $service has the owner's login" >&2
    exit 1
  fi
done
docker compose exec -T postgres bash /docker-entrypoint-initdb.d/10-roles.sh
reach="$(docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d epochweave -qtAc \
  "SELECT count(*) FROM pg_namespace n, (VALUES ('ew_system'), ('ew_console')) AS l(login)
    WHERE n.nspname LIKE 't\\_%' AND has_schema_privilege(l.login, n.oid, 'USAGE')")"
[ "$reach" = 0 ] || { echo "smoke: a system login reaches $reach workspace schemas" >&2; exit 1; }
echo 'ok: only the schema service owns the tables, and making the logins again changes nothing'

step 'Back up, then restore into a fresh database'
docker compose exec -T backup /opt/ew/backup-loop.sh once
check change
backup="$(basename "$(ls "$work"/backups/ew-*.dump)")"
"$here/restore.sh" "$backup"
check restored
events_published

step 'Every check passed'
