#!/bin/bash
set -euo pipefail

BACKUP_DIR="${HAMYLION_BACKUP_DIR:-/backups}"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

require_tools() {
  for tool in pg_dump pg_restore psql createdb sha256sum awk sed date chown age; do
    command -v "$tool" >/dev/null 2>&1 || fail "Required tool is missing: $tool"
  done
  : "${PGHOST:?Set PGHOST}"
  : "${PGPORT:?Set PGPORT}"
  : "${PGDATABASE:?Set PGDATABASE}"
  : "${PGUSER:?Set PGUSER}"
}

valid_database_name() {
  case "$1" in
    ''|*[!a-z0-9_]*|[0-9]*) return 1 ;;
  esac
  [ "${#1}" -le 63 ]
}

integrity_metrics() {
  db="$1"
  psql -X -q -v ON_ERROR_STOP=1 -A -t -F '|' --dbname "$db" -c "
    SELECT
      (SELECT count(*) FROM events),
      (SELECT count(*) FROM outbox),
      (SELECT count(*) FROM outbox o LEFT JOIN events e ON e.id = o.event_id WHERE e.id IS NULL),
      (SELECT count(*) FROM events e WHERE e.status IN ('queued','queue_error','processing','dispatched') AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.event_id = e.id)),
      (SELECT count(*) FROM schema_migrations);
  "
}

check_integrity() {
  db="$1"
  metrics="$(integrity_metrics "$db")"
  old_ifs="$IFS"
  IFS='|'
  # Values are numeric fields emitted by psql; split only on the pipe delimiter.
  set -- $metrics
  IFS="$old_ifs"
  [ "$#" -eq 5 ] || fail "Could not parse database integrity metrics: $metrics"
  events="$1" outbox="$2" orphan_outbox="$3" missing_outbox="$4" migrations="$5"
  case "$orphan_outbox:$missing_outbox" in
    0:0) ;;
    *) fail "Database integrity check failed: orphan_outbox=$orphan_outbox; unacknowledged_events_without_outbox=$missing_outbox" ;;
  esac
  printf '{"events":%s,"outbox":%s,"orphan_outbox":%s,"unacknowledged_events_without_outbox":%s,"schema_migrations":%s}\n' \
    "$events" "$outbox" "$orphan_outbox" "$missing_outbox" "$migrations"
}

backup() {
  [ "$#" -eq 0 ] || fail "Usage: dr.sh backup"
  umask 077
  mkdir -p "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR"
  uid="${HAMYLION_BACKUP_UID:-}"
  gid="${HAMYLION_BACKUP_GID:-}"
  if [ -n "$uid" ] || [ -n "$gid" ]; then
    case "$uid:$gid" in *[!0-9:]*|:*) fail "HAMYLION_BACKUP_UID and HAMYLION_BACKUP_GID must both be numeric" ;; esac
    chown "$uid:$gid" "$BACKUP_DIR"
  fi
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  archive="$BACKUP_DIR/hamylion_${stamp}_$.dump.age"
  tmp="$archive.tmp"
  tmp_hash="$archive.sha256.tmp"
  tmp_meta="$archive.meta.tmp"
  trap 'rm -f "$tmp" "$tmp_hash" "$tmp_meta"' EXIT HUP INT TERM
  [ ! -e "$archive" ] && [ ! -e "$archive.sha256" ] && [ ! -e "$archive.meta" ] && [ ! -e "$archive.complete" ] || fail "Backup archive or sidecar already exists: $archive"

  : "${HAMYLION_BACKUP_AGE_RECIPIENT:?Set HAMYLION_BACKUP_AGE_RECIPIENT to an age public recipient}"
  # Refuse to snapshot an already inconsistent Event/Outbox graph.
  check_integrity "$PGDATABASE" >/dev/null
  # Stream plaintext directly into age; never write a plaintext dump to the backup volume.
  pg_dump --format=custom --no-owner --no-acl --dbname "$PGDATABASE" | age --encrypt --recipient "$HAMYLION_BACKUP_AGE_RECIPIENT" --output "$tmp"
  age --decrypt --identity "${HAMYLION_BACKUP_AGE_IDENTITY_FILE:-/run/age/identity}" "$tmp" | pg_restore --list - >/dev/null
  sha="$(sha256sum "$tmp" | awk '{print $1}')"
  printf '%s\n' "$sha" > "$tmp_hash"
  printf 'source_database=%s\ncreated_utc=%s\npg_dump_version=%s\n' \
    "$PGDATABASE" "$stamp" "$(pg_dump --version | sed 's/[^[:print:]]//g')" > "$tmp_meta"
  chmod 600 "$tmp" "$tmp_hash" "$tmp_meta"
  mv "$tmp" "$archive"
  mv "$tmp_hash" "$archive.sha256"
  mv "$tmp_meta" "$archive.meta"
  printf 'complete\n' > "$archive.complete"
  chmod 600 "$archive.complete"
  if [ -n "${uid:-}" ] && [ -n "${gid:-}" ]; then
    chown "$uid:$gid" "$archive" "$archive.sha256" "$archive.meta" "$archive.complete"
  fi
  trap - EXIT HUP INT TERM
  printf '{"status":"BACKUP_CREATED","archive":"%s","sha256":"%s","source_database":"%s"}\n' \
    "$archive" "$sha" "$PGDATABASE"
}

create_restore_db() {
  [ "$#" -eq 1 ] || fail "Usage: dr.sh create-restore-db restore_database_name"
  target="$1"
  valid_database_name "$target" || fail "Invalid PostgreSQL database name"
  case "$target" in
    restore_*) ;;
    *) fail "Restore rehearsal databases must start with restore_" ;;
  esac
  [ "$target" != "$PGDATABASE" ] || fail "Restore database must differ from source database"
  # createdb fails when the name already exists; no database is dropped or replaced.
  createdb --maintenance-db "$PGDATABASE" --template=template0 "$target"
  printf 'RESTORE_DATABASE_CREATED: %s\n' "$target"
}

restore_verify() {
  [ "$#" -eq 2 ] || fail "Usage: dr.sh restore-verify /backups/archive.dump restore_database_name"
  archive="$1"
  target="$2"
  valid_database_name "$target" || fail "Invalid PostgreSQL database name"
  case "$target" in
    restore_*) ;;
    *) fail "Restore verification target must start with restore_" ;;
  esac
  [ -f "$archive" ] || fail "Encrypted backup archive not found: $archive"
  [ -f "$archive.sha256" ] || fail "Backup checksum file is missing"
  [ -f "$archive.meta" ] || fail "Backup metadata file is missing"
  [ -f "$archive.complete" ] || fail "Backup completion marker is missing; archive is incomplete"
  source_db="$(sed -n 's/^source_database=//p' "$archive.meta")"
  [ -n "$source_db" ] || fail "Backup metadata has no source database"
  [ "$target" != "$source_db" ] || fail "Restore target must differ from the source database"
  expected_sha="$(cat "$archive.sha256")"
  actual_sha="$(sha256sum "$archive" | awk '{print $1}')"
  [ "$expected_sha" = "$actual_sha" ] || fail "Backup SHA-256 mismatch"
  identity="${HAMYLION_BACKUP_AGE_IDENTITY_FILE:-/run/age/identity}"
  [ -r "$identity" ] || fail "Age identity file is not readable: $identity"
  plain="${TMPDIR:-/tmp}/hamylion-restore-$.dump"
  umask 077
  trap 'rm -f "$plain"' EXIT HUP INT TERM
  age --decrypt --identity "$identity" --output "$plain" "$archive"
  chmod 600 "$plain"
  pg_restore --list "$plain" >/dev/null

  # Never overwrite a populated database. This command intentionally does not drop it.
  object_count="$(psql -X -q -v ON_ERROR_STOP=1 -A -t --dbname "$target" -c "
    SELECT count(*) FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema')
      AND n.nspname NOT LIKE 'pg_toast%'
      AND c.relkind IN ('r','p','v','m','S','f');
  ")"
  [ "$object_count" = "0" ] || fail "Restore target is not empty ($object_count user objects); refusing to modify it"

  pg_restore --exit-on-error --single-transaction --no-owner --no-acl --dbname "$target" "$plain"
  metrics="$(check_integrity "$target")"
  printf '{"status":"RESTORE_VERIFIED","source_database":"%s","target_database":"%s","integrity":%s}\n' \
    "$source_db" "$target" "$metrics"
}

if [ "$#" -lt 1 ]; then
  fail "Usage: dr.sh {backup|create-restore-db|restore-verify} [arguments]"
fi
command="$1"
shift
case "$command" in
  backup|create-restore-db|restore-verify) require_tools ;;
  *) fail "Usage: dr.sh {backup|create-restore-db|restore-verify} [arguments]" ;;
esac
case "$command" in
  backup) backup "$@" ;;
  create-restore-db) create_restore_db "$@" ;;
  restore-verify) restore_verify "$@" ;;
esac
