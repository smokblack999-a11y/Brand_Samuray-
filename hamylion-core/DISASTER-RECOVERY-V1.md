# HAMYLION Disaster Recovery v1 — encrypted PostgreSQL backups

## Scope and guarantees

This is an opt-in PostgreSQL logical-backup and restore-rehearsal path. It is not a complete production disaster-recovery system.

- PostgreSQL custom-format dump is streamed directly into `age`; no plaintext dump is written to the backup volume.
- Each completed backup has four files: `.dump.age`, `.sha256`, `.meta`, and `.complete`.
- The SHA-256 digest detects accidental or malicious archive modification; age encryption protects confidentiality. SHA-256 is not an authenticity signature.
- Backup refuses an inconsistent Event/Outbox relationship.
- Restore checks the completion marker, metadata and checksum, decrypts using a private age identity, validates the archive, and restores only into a separate empty database prefixed `restore_`.
- Restore uses a single PostgreSQL transaction. It never drops a database or overwrites a populated target.
- The private age identity is mounted read-only only into the separate `restore` maintenance service. The normal `backup` service receives only the public recipient.

## One-time key setup

Run from `hamylion-core/` on a trusted operator machine:

```sh
mkdir -p secrets backups
chmod 700 secrets backups
age-keygen -o secrets/identity
chmod 600 secrets/identity
age-keygen -y secrets/identity
```

Copy the displayed public `age1...` recipient into `HAMYLION_BACKUP_AGE_RECIPIENT` in `.env`. Keep `secrets/identity` offline or in an approved secret manager when not performing a restore. Never commit it or send it through chat. The repository ignore rules exclude `secrets/` and `backups/`.

## Create a backup

Set `HAMYLION_BACKUP_UID` and `HAMYLION_BACKUP_GID` to the host user's numeric IDs (from `id -u` and `id -g`) in `.env`. Then:

```sh
docker compose up -d postgres
docker compose --profile maintenance run --rm backup backup
```

The encrypted archive and sidecars are written to `hamylion-core/backups/`. Inspect the JSON result and confirm that all four files exist. The completion marker is written last; an archive without it is incomplete.

## Restore rehearsal

Use a new database name; never point this procedure at the live application database.

```sh
docker compose --profile maintenance run --rm backup create-restore-db restore_hamylion_verify
docker compose --profile maintenance run --rm restore restore-verify /backups/<archive-name>.dump.age restore_hamylion_verify
```

The restore runner mounts `./secrets` read-only at `/run/age` and reads `/run/age/identity`. It mounts the backup directory read-only. The target database must already exist, be empty, and have a `restore_` prefix. The restored database is left in place for operator inspection; no cleanup or `dropdb` command is provided.

The restore container decrypts into a mode-0600 temporary file and removes it on normal exit or handled termination. For hosts where temporary storage is not encrypted, configure `TMPDIR` to a protected tmpfs before running restore; this is an operational requirement for protecting plaintext during restore.

## Important limits

- **No external/off-host copy is configured.** The current implementation stores encrypted archives only in the local `backups/` bind mount. Loss of that host or disk can still destroy all local backups.
- No S3, Backblaze B2, Google Drive or other provider is selected or configured. No network upload is performed. Provider credentials, bucket/container, endpoint, retention and lifecycle policy must be explicitly configured before off-site replication can be implemented safely.
- PostgreSQL only. This does not back up Redis AOF/Streams or other host state. Redis Stream reconstruction from PostgreSQL Event/Outbox is a separate tested recovery path, not a substitute for Redis AOF backup.
- The dump uses `--no-owner --no-acl`; PostgreSQL roles, passwords and grants are not included. Recreate and verify runtime roles before starting API/Worker after a disaster restore.
- No schedule, retention deletion, backup alerting, key rotation or automatic recovery drill is implemented.
- RPO/RTO are not defined or measured. A CI round-trip does not prove production recovery time or recovery-point guarantees.
- A logical `pg_dump` is not a replacement for a separately tested cluster/global-role recovery plan.

## CI evidence and release gate

The prior PostgreSQL 16 CI rehearsal (run [47553430268](https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/47553430268)) tested the earlier unencrypted backup implementation. It does **not** verify the current age-encrypted flow or the restore-only private-key mount introduced in this branch. A fresh CI run must pass before this encrypted implementation can be marked VERIFIED.

Do not merge or deploy to production until encrypted backup creation, decryption/restore, tamper rejection, populated-target refusal, secret isolation, off-host replication and timed restore drills are verified.
