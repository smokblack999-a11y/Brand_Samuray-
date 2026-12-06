# HAMYLION Core V3 — reliability branch

Portable event infrastructure for X10THINC and other projects.

## Implemented

- PostgreSQL event journal with per-project idempotency constraint;
- event + Outbox persisted in one PostgreSQL transaction;
- same idempotency key with a different event type or payload is rejected with HTTP 409;
- leased Outbox publisher using PostgreSQL row locks and Redis Streams;
- configurable stream destination persisted per Outbox row;
- at-least-once publication semantics (a crash after Redis XADD can create a duplicate);
- atomic worker processing lease and owner-checked finalization;
- retry, stale-dispatch recovery, manual replay, and dead-letter publication routed through Outbox;
- short-lived, one-use WebSocket tickets stored as hashes and bound to a project;
- migration runner protected by a PostgreSQL advisory lock, including backfill of legacy pending events;
- Compose health checks and migration-before-service startup ordering;
- separate privileged PostgreSQL migration credentials from the restricted API/Worker database role;
- runtime DB role is explicitly stripped of superuser, database/role creation, replication, RLS bypass, and inherited privileges; it receives application DML grants only;
- Redis requires authentication and is not published on a host port;
- required environment-provided database and Redis URLs; no embedded default database password.

## Verification

**CI verified on GitHub Actions**

The branch's CI completed successfully against PostgreSQL 16 and Redis 7.

| Integration scenario | Result |
|---|---|
| 12 concurrent duplicate event requests produce one Event + one Outbox | PASS |
| Reusing an idempotency key with a different payload returns 409 | PASS |
| Stale legacy dispatched event without Outbox gets a replacement Outbox row | PASS |
| Crash after Redis XADD before PostgreSQL publication commit: lease expiry recovers; duplicate is expected | PASS |
| Worker crash after WebSocket send: pending message is reclaimed and retried after lease expiry | PASS |
| Duplicate stream message after recovery is ACKed without a second dispatch | PASS |
| Delivery ACK cannot be overwritten by a late worker failure | PASS |
| Redis outage leaves Outbox durable; publication resumes after recovery | PASS |
| Two concurrent worker claims cannot own the same queued event | PASS |
| WebSocket ticket can be consumed only once | PASS |
| Legacy schema upgrade backfills pending events; concurrent migration runners serialize | PASS |
| Dead-letter state and Redis stream publication use the Outbox | PASS |

Static CI also passed Python compilation, Compose YAML structure checks, and `git diff --check`. A separate CI job built and started the full Docker Compose stack, verified the migration container exited successfully, and received a successful `/health` response from the API.

Not yet verified: production reverse-proxy log redaction, backup/restore, load testing, multi-node failover, and isolated staging. The crash windows covered by the integration tests are deterministic fault-injection tests, not power-loss or host-level kill tests. The branch is not production-ready.

## Local configuration

Copy `.env.example` to `.env` and replace every placeholder with independent random secrets. The migration service uses `MIGRATION_DATABASE_URL` (privileged); API and Worker use `DATABASE_URL` (restricted application role). Redis is protected by `REDIS_PASSWORD` and the authenticated `REDIS_URL`. URL-encode special characters in credentials before placing them in connection URLs.\n\n**Existing-volume upgrade:** changing `POSTGRES_ADMIN_USER` does not rename or create a PostgreSQL role inside an already initialized volume. Set `POSTGRES_ADMIN_USER` and `POSTGRES_ADMIN_PASSWORD` to the existing database administrator credentials (the previous `POSTGRES_USER` / `POSTGRES_PASSWORD` values, if that was how this Compose stack was initialized). Choose a different `HAMYLION_APP_DB_USER` for the new restricted runtime role; never reuse the migration account. Back up the volume before changing credentials or starting the new migration configuration.

From this directory:

```sh
docker compose up --build
```

The API is bound to `127.0.0.1:8000` by default. Put it behind a TLS-terminating reverse proxy before exposing it remotely. Uvicorn access logging is disabled so WebSocket ticket query values are not written by its default access logger; reverse-proxy logging must also redact the ticket parameter.

## Security controls

- HTTP request bodies are capped at 1 MiB by default (configurable).
- Event writes, manual replay, and WebSocket ticket creation use per-project Redis rate limits; the API fails closed if Redis is unavailable.
- Browser WebSocket Origin values must match the exact `HAMYLION_WS_ALLOWED_ORIGINS` allowlist.
- WebSocket tickets remain in the query string; reverse proxies and observability systems must redact the `ticket` parameter. See [Security Audit v1](SECURITY-AUDIT-V1.md) for release gates.

## WebSocket client flow

1. Call `POST /v1/ws-ticket` with the project API key in the `X-API-Key` header.
2. Connect to `/v1/ws?ticket=<one-time-ticket>` within 45 seconds.
3. The ticket is consumed atomically and cannot be reused or used for another project.
4. Do not persist or log the raw ticket. The server stores only its SHA-256 hash.

The permanent API key in the WebSocket URL is no longer accepted. Existing clients must be updated to request a ticket first.

## Delivery semantics and limitations

- Delivery is at-least-once, not exactly-once.
- A process crash after Redis accepts XADD but before PostgreSQL records publication can cause duplicate stream messages.
- A worker crash after WebSocket send but before the database transition can cause duplicate client delivery. Clients should deduplicate by `event_id`.
- WebSocket send success is not proof that the business operation completed. The authenticated destination ACK endpoint remains a separate application-level signal.
- The migration runner is a minimal in-repository, idempotent SQL migration mechanism, not Alembic.
- The default Compose port binding is local-only. Remote deployment, TLS proxy configuration, backup/restore, monitoring, and secret rotation are deployment responsibilities.

## Release gate

Compose startup and deterministic crash-recovery integration checks have passed in CI. The security changes that split database roles, demote a legacy superuser runtime role, restrict schema privileges, and enable Redis authentication passed GitHub Actions CI. Do not merge or deploy to production until those checks pass, and reverse-proxy log review, backup/restore rehearsal, load/soak testing, multi-node failure testing, and isolated staging checks have passed. The existing working branch is intentionally untouched.


## Disaster recovery v1

An opt-in PostgreSQL backup/restore rehearsal is available through the \`maintenance\` Compose profile. It writes checksummed custom-format archives outside Git, refuses inconsistent Event/Outbox state and restores only into a new, empty database prefixed with \`restore_\`. It never drops or replaces a database.

See [DISASTER-RECOVERY-V1.md](DISASTER-RECOVERY-V1.md) for the operator commands and limitations. This is PostgreSQL-only: Redis AOF/Streams recovery, runtime-role recreation, encrypted off-host copies, scheduling, RPO and RTO remain open release gates.


The PostgreSQL 16 backup/restore rehearsal passed in [GitHub Actions run 47553430268](https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/47553430268): fresh-database restore, fixture verification, corrupted-archive rejection and populated-target refusal. This does not cover Redis AOF/Streams recovery or production RPO/RTO.


## Redis disaster recovery v1

For confirmed Redis Stream data loss, the operator can reconstruct the primary and dead-letter Streams from PostgreSQL Event/Outbox records using private staging keys and an atomic Lua switch. The command refuses existing live Streams, excludes delivered Events, preserves dead-letter state, and verifies a durable Event-ID inventory. Stop the Worker before running it.

See [REDIS-DISASTER-RECOVERY-V1.md](REDIS-DISASTER-RECOVERY-V1.md). Delivery remains at-least-once; this does not replace Redis AOF backups or establish production RPO/RTO.


Redis Stream reconstruction passed in [GitHub Actions run 47576956435](https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/47576956435): 19 PostgreSQL 16 + Redis 7 integration tests, static validation, PostgreSQL backup/restore, and full Compose startup all passed. This does not replace Redis AOF/off-host backups or establish production RPO/RTO.


## Encrypted backup maintenance

The isolated branch `security/hamylion-encrypted-backups-v1` adds a maintenance-only `age` image and streams PostgreSQL custom-format dumps directly into encryption. Only the public age recipient belongs in `.env`; the private identity is mounted read-only for an explicit restore rehearsal. See [ENCRYPTED-BACKUP-V1.md](ENCRYPTED-BACKUP-V1.md). This does not yet replicate backups off-site or implement key rotation/scheduled drills. Redis AOF was already enabled in the Redis service command (`--appendonly yes`); this change does not claim to add or verify host-level Redis persistence.
