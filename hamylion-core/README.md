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
- exact browser Origin allowlist and ticket authentication in the first WebSocket frame (no URL bearer credentials);
- Redis-backed per-project HTTP token bucket with fail-closed behavior;
- distributed per-project WebSocket connection cap using renewable Redis leases; default cap 20, 60-second lease, 20-second renewal;
- cross-process Worker-to-API WebSocket delivery through Redis Pub/Sub with per-request acknowledgements from API processes; Worker retries when no connected client confirms a socket send; Compose starts Worker only after the API's Redis-listener-aware healthcheck is healthy;
- configurable ASGI request-body cap, including streamed/chunked bodies;
- periodic cleanup of expired and old used WebSocket tickets;
- migration runner protected by a PostgreSQL advisory lock, including backfill of legacy pending events;
- Compose health checks and migration-before-service startup ordering;
- separate privileged PostgreSQL migration credentials from the restricted API/Worker database role;
- runtime DB role is explicitly stripped of superuser, database/role creation, replication, RLS bypass, and inherited privileges; it receives application DML grants only;
- Redis requires authentication and is not published on a host port;
- required environment-provided database and Redis URLs; no embedded default database password.

## Verification

**CI verified on GitHub Actions**

The branch's CI completed successfully against PostgreSQL 16 and Redis 7, including the WebSocket security, token-bucket, body-limit, and cleanup tests.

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
| Exact WebSocket Origin allowlist and first-frame ticket handshake; replay rejected | PASS |
| Per-project Redis token bucket; fail-closed Redis outage; tenant isolation; Retry-After | PASS |
| Distributed WebSocket connection cap; per-project isolation; lease renewal/release and stale-lease reclamation | PASS |
| Worker-to-API cross-process WebSocket delivery via Redis Pub/Sub; positive socket-send ACK and zero-client retry signal | PASS |
| Oversized chunked request body rejected with HTTP 413 | PASS |
| Expired and old used WebSocket tickets purged | PASS |
| JavaScript SDK fetches one-use ticket and never places it in the WebSocket URL | PASS (2 Node tests) |
| Legacy schema upgrade backfills pending events; concurrent migration runners serialize | PASS |
| Dead-letter state and Redis stream publication use the Outbox | PASS |

Static CI also passed Python compilation, Compose YAML structure checks, and `git diff --check`. A separate CI job built and started the full Docker Compose stack, verified the migration container exited successfully, and received a successful `/health` response from the API.

Not yet verified: production reverse-proxy log redaction, off-host/encrypted backup recovery, load testing, multi-node failover, and isolated staging. The crash windows covered by the integration tests are deterministic fault-injection tests, not power-loss or host-level kill tests. The branch is not production-ready.

## Local configuration

Copy `.env.example` to `.env` and replace every placeholder with independent random secrets. The migration service uses `MIGRATION_DATABASE_URL` (privileged); API and Worker use `DATABASE_URL` (restricted application role). Redis is protected by `REDIS_PASSWORD` and the authenticated `REDIS_URL`. URL-encode special characters in credentials before placing them in connection URLs.\n\n**Existing-volume upgrade:** changing `POSTGRES_ADMIN_USER` does not rename or create a PostgreSQL role inside an already initialized volume. Set `POSTGRES_ADMIN_USER` and `POSTGRES_ADMIN_PASSWORD` to the existing database administrator credentials (the previous `POSTGRES_USER` / `POSTGRES_PASSWORD` values, if that was how this Compose stack was initialized). Choose a different `HAMYLION_APP_DB_USER` for the new restricted runtime role; never reuse the migration account. Back up the volume before changing credentials or starting the new migration configuration.

From this directory:

```sh
docker compose up --build
```

The API `/health` endpoint reports ready only after the Redis WebSocket delivery listener has subscribed and Redis responds to `PING`. The API is bound to `127.0.0.1:8000` by default. `WEBSOCKET_ALLOWED_ORIGINS`, `PROJECT_RATE_LIMIT_PER_MINUTE`, `MAX_REQUEST_BODY_BYTES`, and WebSocket connection quota/lease settings are passed into the API container. Put it behind a TLS-terminating reverse proxy before exposing it remotely. Uvicorn access logging is disabled. Tickets are not placed in URLs; configure proxy logging to avoid sensitive request metadata.

## WebSocket client flow

1. Call `POST /v1/ws-ticket` with `X-API-Key`.
2. Connect to `/v1/ws` without query parameters within 45 seconds.
3. Within five seconds, send `{"type":"auth","ticket":"<one-time-ticket>"}` as the first WebSocket frame.
4. The ticket is consumed atomically and cannot be reused or used for another project.
5. Set `WEBSOCKET_ALLOWED_ORIGINS` to exact comma-separated browser origins. Origin-less native clients still require the one-use ticket.

The JavaScript SDK `connect()` method is asynchronous and retrieves/sends the ticket automatically.

## PostgreSQL backup and isolated restore rehearsal

Create a local custom-format backup with owner-only permissions and a SHA-256 sidecar:

```sh
bash scripts/backup-postgres.sh
```

Verify a backup by restoring it into a newly created temporary database (the script drops only that temporary database on exit):

```sh
bash scripts/verify-postgres-restore.sh backups/hamylion-YYYYMMDDTHHMMSSZ.dump
```

The CI Compose job runs this backup/restore rehearsal against its disposable PostgreSQL instance. This validates the script and a same-instance restore path; it does not prove off-host disaster recovery. Backups can contain customer and business data: keep them outside Git, restrict access, encrypt them before off-host transfer, and test restore onto a separate host before production. No remote backup provider, paid storage, or automated retention/deletion is configured.

## Optional TLS edge (prepared, not deployed)

The default Compose stack keeps the API bound to host loopback. An optional Caddy overlay is provided; it is not enabled by the default command and has not been exposed to the public internet.

Before enabling it:
1. Point the domain's DNS A/AAAA records at the deployment host.
2. Set `HAMYLION_DOMAIN` and `ACME_EMAIL` in `.env`.
3. Set `WEBSOCKET_ALLOWED_ORIGINS` to the exact browser application origin(s), not automatically to the API hostname.
4. Allow inbound TCP 80/443 and UDP 443 if HTTP/3 is desired.
5. Start with `docker compose -f docker-compose.yml -f docker-compose.edge.yml up --build -d`.

Caddy obtains and renews public certificates automatically and proxies HTTP plus WebSocket upgrades to the internal API service. Persistent Caddy certificate/configuration state is stored in named volumes. The edge overlay's Caddyfile and merged Compose configuration pass CI validation; a real certificate, DNS, firewall, external TLS scan, and end-to-end browser WebSocket test still require a controlled staging host.

Do not enable this overlay on production until DNS ownership, origin allowlist, secret handling, firewall rules, and staging checks have been reviewed. No domain, certificate, or public service has been configured by this change.

## Delivery semantics and limitations

- Delivery is at-least-once, not exactly-once.
- A process crash after Redis accepts XADD but before PostgreSQL records publication can cause duplicate stream messages.
- A worker crash after WebSocket send but before the database transition can cause duplicate client delivery. Clients should deduplicate by `event_id`.
- WebSocket send success is not proof that the business operation completed. The authenticated destination ACK endpoint remains a separate application-level signal.
- The migration runner is a minimal in-repository, idempotent SQL migration mechanism, not Alembic.
- The default Compose port binding is local-only. Remote deployment, TLS proxy configuration, backup/restore, monitoring, and secret rotation are deployment responsibilities.

## Release gate

Compose startup and deterministic crash-recovery integration checks have passed in CI. The current security branch also contains tests for WebSocket origin enforcement, single-use handshake/replay rejection, rate limits, request-body caps, and JavaScript SDK ticket transport; verify the latest branch CI run before relying on those changes. The security changes that split database roles, demote a legacy superuser runtime role, restrict schema privileges, and enable Redis authentication passed GitHub Actions CI. Do not merge or deploy to production until reverse-proxy log review, off-host encrypted backup/restore rehearsal, load/soak testing, multi-node failure testing, and isolated staging checks have passed. The existing working branch is intentionally untouched.
