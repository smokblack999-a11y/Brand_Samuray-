#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 <custom-format-backup.dump>" >&2
  exit 2
fi

BACKUP_FILE="$(realpath "$1")"
test -s "$BACKUP_FILE"
if [[ -f "$BACKUP_FILE.sha256" ]]; then
  (cd "$(dirname "$BACKUP_FILE")" && sha256sum -c "$(basename "$BACKUP_FILE").sha256")
fi

RESTORE_DB="hamylion_restore_$(date -u +%Y%m%d%H%M%S)_$$"
cleanup() {
  docker compose exec -T postgres sh -ec 'dropdb --if-exists -U "$POSTGRES_USER" "$1"' sh "$RESTORE_DB" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker compose exec -T postgres sh -ec 'createdb -U "$POSTGRES_USER" "$1"' sh "$RESTORE_DB"
docker compose exec -T postgres sh -ec 'pg_restore --exit-on-error --no-owner --no-privileges -U "$POSTGRES_USER" -d "$1"' sh "$RESTORE_DB" < "$BACKUP_FILE"

TABLES_OK="$(docker compose exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d "$1" -Atc "$2"' sh "$RESTORE_DB" "SELECT (to_regclass('public.projects') IS NOT NULL AND to_regclass('public.events') IS NOT NULL AND to_regclass('public.outbox') IS NOT NULL AND to_regclass('public.websocket_tickets') IS NOT NULL)")"
if [[ "$TABLES_OK" != "t" ]]; then
  echo "Restore verification failed: required HAMYLION tables are missing" >&2
  exit 1
fi

EVENT_COUNT="$(docker compose exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d "$1" -Atc "SELECT count(*) FROM events"' sh "$RESTORE_DB")"
OUTBOX_COUNT="$(docker compose exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d "$1" -Atc "SELECT count(*) FROM outbox"' sh "$RESTORE_DB")"
printf 'Restore rehearsal PASS: events=%s outbox=%s database=%s\n' "$EVENT_COUNT" "$OUTBOX_COUNT" "$RESTORE_DB"
