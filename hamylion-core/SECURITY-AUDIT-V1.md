# HAMYLION Security Audit v1

## Scope and evidence

Read-only code review plus branch-isolated remediation of the PostgreSQL and Redis deployment configuration.

Repository branch: `fix/hamylion-reliability-v3`

Verified CI run:
- [GitHub Actions run 47444165533](https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/47444165533)
- Tested branch commit: `eaaf826fbc8262f9168f2ee4a3be8fc4dcc07129`
- PostgreSQL 16 and Redis 7 integration suite: 10 passed, 0 failed
- Python compile, Compose YAML validation, and whitespace validation: PASS
- Full Compose build/startup: PASS
- Migration service exit code: 0
- API startup and `/health`: PASS
- Runtime role privilege assertions: PASS
- Compose cleanup: PASS

## Findings and remediation

| Finding | Severity | Status | Evidence |
|---|---|---|---|
| API and Worker used the same database identity as the Compose `POSTGRES_USER`; official Postgres initialization gives that identity superuser privileges | CRITICAL | FIXED / VERIFIED | Migration-only admin URL is separated from runtime URL; CI creates the runtime identity as a legacy superuser before migration and verifies demotion |
| Runtime database role could inherit schema-creation privileges or modify migration metadata | HIGH | FIXED / VERIFIED | Explicit role flags, `NOINHERIT`, DML-only grants, `REVOKE CREATE ON SCHEMA public FROM PUBLIC`, no privileges on `schema_migrations`; CI assertions pass |
| Redis accepted unauthenticated connections inside the Compose network | HIGH | FIXED / VERIFIED | Redis `requirepass`, authenticated `REDIS_URL`, healthcheck authenticated; no host port published |
| Worker and API were separate containers but used process-local WebSocket managers | CRITICAL | FIXED / INTEGRATION CI VERIFIED | Redis Pub/Sub request/ack bridge routes Worker events to API-owned sockets; worker waits for successful socket-send acknowledgement; API readiness gates Worker startup |
| WebSocket ticket is carried in the URL query string | MEDIUM | INTEGRATION + COMPOSE CI VERIFIED | Server accepts the ticket only in the first WebSocket frame; JavaScript SDK fetches it over authenticated HTTP and refuses query/fragment/credential-bearing socket URLs |
| No WebSocket Origin allowlist | MEDIUM | INTEGRATION + COMPOSE CI VERIFIED | Exact allowlist is checked before accept; Compose now passes WEBSOCKET_ALLOWED_ORIGINS to API. Origin-less native clients still rely on ticket authentication |
| No endpoint rate limits or per-project quotas | HIGH | PARTIALLY FIXED / CI VERIFIED | Atomic Redis token bucket now applies per project to authenticated HTTP endpoints; no plan-level monthly quota yet |
| Expired/used WebSocket ticket rows are not periodically purged | MEDIUM | INTEGRATION + COMPOSE CI VERIFIED | Worker deletes expired tickets and used tickets older than one day every ten minutes |
| No explicit request-body size limit in the application | MEDIUM | INTEGRATION + COMPOSE CI VERIFIED | ASGI middleware rejects declared or streamed HTTP bodies above configurable 1 MiB default; ingress-level limits still required for defense in depth |
| No TLS/reverse-proxy configuration in this Compose stack | HIGH for remote exposure | TEMPLATE EXISTS / NOT DEPLOYED | Optional Caddy overlay with automatic HTTPS, WebSocket proxying, security headers, persistent certificate state, and API health dependency. DNS, firewall, certificate issuance, and external scan remain unverified |
| Backup/restore, load/soak, multi-node failover, and isolated staging are not verified | RELEASE BLOCKERS | CI VERIFIED / OFF-HOST DR NOT VERIFIED | Custom-format backup plus checksum and isolated temporary-database restore script added; off-host restore, encryption, retention, and separate-host recovery remain unverified |

## Operational note: existing PostgreSQL volumes

Changing `POSTGRES_ADMIN_USER` does not rename roles in an existing PostgreSQL volume. For an existing deployment, use the prior database administrator credentials as the new `POSTGRES_ADMIN_USER` and `POSTGRES_ADMIN_PASSWORD`. Set `HAMYLION_APP_DB_USER` to a different, new runtime identity. The migration account must never be reused as the runtime identity.

Back up the PostgreSQL volume before changing the deployment environment. This branch has not been deployed against any user data.

## Release decision

**NOT PRODUCTION READY.**

The PostgreSQL privilege escalation path and unauthenticated Redis configuration are corrected and verified in isolated CI. The remaining open findings, especially WebSocket origin/log controls, rate limiting, payload limits, TLS, backups, and staging, must be closed before remote production exposure.

No merge, production deployment, paid infrastructure, or modification of the original working branch was performed.


## Security Hardening v2 — WebSocket transport

Branch: `fix/hamylion-reliability-v3`

Changes:
- Browser WebSocket connections are checked against exact `WEBSOCKET_ALLOWED_ORIGINS` values before accept.
- WebSocket bearer tickets are no longer accepted in URL query parameters. The client sends a JSON auth frame immediately after connect; the server enforces a five-second authentication deadline and consumes the stored ticket hash atomically.
- Origin-less native clients remain supported, but still require the one-use ticket. Browser clients always send Origin and are rejected unless explicitly allowlisted.
- Worker periodically removes expired tickets and used tickets older than one day.

Operational requirement:
- Set `WEBSOCKET_ALLOWED_ORIGINS` to exact production browser origins before enabling browser clients. The example value is documentation only and must be replaced.
- This does not solve proxy/header logging, TLS, request-size limits, or rate limiting; those remain separate controls.

Verification: GitHub Actions run 47575326238 on commit f1a2d59d6fd846b7efe9d1efdb2b7b9fbc9a5862 completed successfully: static validation PASS; integration suite 24 passed, 0 failed; full Docker Compose build/startup PASS; migration exit code 0; API health (including Redis Pub/Sub readiness) PASS; Worker waited for API health; DB runtime privilege assertions PASS; backup/restore rehearsal PASS; Compose cleanup PASS. Node SDK tests reported 2 passed, 0 failed. Latest changes after this tested commit are documentation-only. Original working branch remains unchanged; no production deployment performed.


## Security Hardening v3 — API abuse and payload bounds

Implemented on the isolated branch:
- Atomic Redis token bucket, default 120 authenticated HTTP requests/minute, with Retry-After. Redis failure returns HTTP 503 (fail closed); excess returns HTTP 429. Token refill smooths the fixed-window boundary burst.
- ASGI request-body middleware rejects oversized Content-Length and chunked bodies; default 1 MiB, configurable with `MAX_REQUEST_BODY_BYTES`.
- Integration tests cover the rate-limit threshold and chunked-body rejection.

Limitations:
- Fixed-window limiting permits boundary bursts; this is not a token bucket.
- No per-endpoint differentiated quotas, WebSocket concurrent-connection cap, or monthly plan quota.
- Reverse-proxy body limits and TLS remain required.

Verification: rate-limit, tenant-isolation, fail-closed, and Retry-After tests are included in the 19-test passing integration run.


## SDK compatibility note

The JavaScript SDK `connect()` method fetches a one-time ticket over authenticated HTTP and sends it in the first WebSocket frame. It no longer puts the API key or ticket in the WebSocket URL. Two Node tests passed for ticket retrieval and URL credential rejection. External clients not using this SDK must adopt the same handshake.


## WebSocket handshake correction

A code review found that the WebSocket endpoint accepted the connection before reading the authentication frame, then the connection manager attempted to accept it a second time. This would fail with a real ASGI WebSocket. The manager now supports registering an already-accepted socket, and the endpoint uses that path after ticket validation. Endpoint tests cover valid authentication, unlisted Origin rejection, and replay rejection.

Compose now explicitly passes `WEBSOCKET_ALLOWED_ORIGINS`, `PROJECT_RATE_LIMIT_PER_MINUTE`, and `MAX_REQUEST_BODY_BYTES` to the API container. The branch CI static check asserts that these environment keys are wired.

The JavaScript SDK rejects WebSocket URLs containing credentials, query strings, or fragments. A Node test verifies that the one-use ticket is fetched using the API key over HTTPS and sent only in the first WebSocket frame.

All changes remain isolated to `fix/hamylion-reliability-v3`. Status remains CI PENDING until the latest complete run succeeds.


## TLS edge preparation

An optional Caddy 2.11.9 overlay and Caddyfile now provide automatic HTTPS, reverse proxying (including WebSocket upgrades), baseline security headers, and persistent certificate/configuration volumes. It is deliberately separate from the default Compose stack. API healthcheck gates Caddy startup. The overlay has not been exposed to a public host; DNS, inbound firewall, ACME issuance, external TLS scan, and browser end-to-end tests remain BLOCKED pending a controlled staging environment and domain configuration.


## Backup/restore tooling

Added `scripts/backup-postgres.sh` (custom-format pg_dump, restrictive file permissions, SHA-256 sidecar) and `scripts/verify-postgres-restore.sh` (restore into a newly created temporary database and verify required tables/counts; cleanup targets only that temporary database). The CI Compose job successfully ran both against a disposable database in run 47575208352. This is not an offsite disaster-recovery proof: encryption, remote storage, retention policy, and restore on a separate host remain unconfigured.


## WebSocket connection quota

Added a Redis sorted-set lease per project to enforce a distributed concurrent WebSocket cap (default 20). Leases are renewed every 20 seconds with a 60-second expiry, released on disconnect, and stale entries are pruned atomically during acquisition. If Redis cannot grant or renew a lease, the WebSocket is closed with 1013 rather than bypassing the cap. Integration tests cover per-project isolation, capacity rejection, renewal/release, and stale-lease reclamation. Plan-level monthly usage quotas remain unimplemented.


## Cross-process WebSocket delivery

The API and Worker are separate Compose services, so an in-memory-only connection manager cannot deliver Worker events to API-owned sockets. Replaced the worker-side local broadcast assumption with Redis Pub/Sub request/ack transport. Every API process subscribes to the delivery channel, fans out to its local sockets, and publishes a per-request acknowledgement with the number of successful socket sends. Worker waits for API acknowledgements and treats zero successful sends as no destination, preserving retry behavior. Integration tests exercise this Redis path and verify the no-client case. This is still at-least-once delivery: process failure after a socket send but before the worker commits state can cause a duplicate; clients should deduplicate by event_id.


API readiness now depends on the Redis WebSocket Pub/Sub listener being subscribed and Redis answering PING. The API healthcheck gates the optional Caddy edge on this readiness condition, preventing the edge from routing traffic while cross-process event delivery is unavailable.
