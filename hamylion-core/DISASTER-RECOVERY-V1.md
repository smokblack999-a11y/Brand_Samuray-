# HAMYLION Disaster Recovery v1

## Scope

This is a guarded PostgreSQL logical-backup and restore-rehearsal path for the HAMYLION database. It is not a complete production disaster-recovery system.

- Backup format: PostgreSQL custom archive (\`pg_dump -Fc\`).
- Archive validation: \`pg_restore --list\` plus SHA-256 sidecar.
- Event integrity: refuses to back up or accept a restore with orphan Outbox rows, or queued/queue_error/processing/dispatched Events that have no Outbox row.
- Restore: only into a separately named, empty database whose name starts with \`restore_\`.
- Restore runs in one PostgreSQL transaction. A failed restore is rolled back.
- No command drops a database, replaces a populated database, or deletes an existing backup.
- Backup files and sidecars are mode \`0600\`; the local backup directory is mode \`0700\`. The maintenance container changes file ownership to \`HAMYLION_BACKUP_UID:GID\`.

## Run manually

From \`hamylion-core/\`, with the existing \`.env\` populated:

Set the backup-file owner to the host user (\`id -u\` and \`id -g\`), then run:

\`\`\`sh
docker compose up -d postgres
docker compose --profile maintenance run --rm backup backup
\`\`\`

The archive is written to \`hamylion-core/backups/\`. The folder is excluded by the repository \`.gitignore\`.

A completed backup consists of four files with the same base name:

- \`.dump\` — PostgreSQL custom archive.
- \`.sha256\` — SHA-256 digest of the archive.
- \`.meta\` — source database, UTC creation time and pg_dump version.
- \`.complete\` — written last; absence means the backup is incomplete.

Restore rehearsal requires a new, empty target database. The helper only creates a database with a \`restore_\` prefix and relies on PostgreSQL \`createdb\`, which refuses an existing name:

\`\`\`sh
docker compose --profile maintenance run --rm backup create-restore-db restore_hamylion_verify
docker compose --profile maintenance run --rm backup restore-verify /backups/<archive-name>.dump restore_hamylion_verify
\`\`\`

The verification command checks the marker, metadata, SHA-256 and archive structure before connecting to the target. It refuses a non-empty target, restores with \`--single-transaction\`, then checks Event/Outbox integrity. The restored database is deliberately left in place for inspection; no cleanup or \`dropdb\` command is provided.

## Important limits

- **PostgreSQL only.** This does not back up the Redis AOF volume or Redis Streams. A PostgreSQL restore alone does not prove that pending Redis deliveries have been reconstructed. Redis-loss recovery and safe Outbox re-arming remain separate release gates.
- The dump omits owners and ACLs (\`--no-owner --no-acl\`). PostgreSQL roles, passwords, connection strings and grants are not part of the archive. Restore must recreate/configure the runtime role and verify its grants before the API or Worker is started.
- Archives are **not encrypted by this tool**. Keep the backup directory on encrypted storage and copy backups off the database host using an approved protected channel. Do not upload raw dumps to public repositories, chat attachments or CI artifacts.
- No automatic schedule, retention deletion, off-site replication, backup alerting or key management is included.
- RPO/RTO are **not defined or measured**. The workflow verifies a logical backup/restore path; it does not establish recovery time under production load or a point-in-time recovery objective.
- A logical \`pg_dump\` is not a replacement for a separately tested cluster/global-role recovery plan.

## CI acceptance test

The \`backup-restore\` job uses an ephemeral PostgreSQL 16 service, runs the repository migration runner, inserts one Event and matching Outbox row, creates a backup, restores it into a new database and checks the fixture. It also verifies that a corrupted archive and an already-populated restore target are rejected.

A passing CI run establishes only that this controlled database round-trip works. It does not make HAMYLION production-ready.


## Verified evidence

The controlled PostgreSQL 16 rehearsal passed in [GitHub Actions run 47553430268](https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/47553430268), on code/workflow commit \`fa73808ae658949617d16990c515357b8cbcfa4a\`.

Verified in that run:
- the repository migration runner created the schema;
- one test Event and its matching Outbox row were seeded;
- the backup archive was created and validated;
- archive was restored into a new empty \`restore_hamylion_ci\` database;
- the fixture Event was present after restore;
- a tampered archive was rejected by SHA-256 verification;
- restore into an already-populated target was refused;
- static checks, existing PostgreSQL/Redis reliability tests and full Compose startup also passed.

This is a reproducible CI rehearsal, not an operational backup of the user's data, and not proof of Redis recovery or a production RPO/RTO.
