# HAMYLION Reliability v3 — implementation contract and status

Base: `feat/x10thinc-hamylion-v3` at `e7a1756d09b8a1392dd05a3b320cafeb8adeaf8b`.
Working branch: `fix/hamylion-reliability-v3`.
The existing working branch is not modified.

## Current implementation status

| Area | Code status | Runtime verification |
|---|---|---|
| Event + Outbox same PostgreSQL transaction | CODE EXISTS | PASS — integration CI |
| Outbox publisher with row locks and lease token | CODE EXISTS | PASS — integration CI |
| Stale recovery routed through Outbox, including missing legacy Outbox row | CODE EXISTS | PASS — integration CI; manual replay path NOT VERIFIED |
| Worker atomic processing lease | CODE EXISTS | PASS — concurrent claim test |
| Migration runner with advisory lock | CODE EXISTS | PASS — legacy upgrade + concurrent runner test |
| Backfill of legacy queued/queue_error/processing events | CODE EXISTS | PASS — integration CI |
| Compose health and migration ordering | CODE EXISTS | PASS — full Compose startup CI |
| Hashed, expiring, one-use WebSocket ticket | CODE EXISTS | PASS — atomic single-use test; expiry/project-isolation paths NOT separately tested |
| PostgreSQL + Redis integration tests | CODE EXISTS | PASS — 6 integration tests |
| Migration upgrade/concurrency tests | CODE EXISTS | PASS — integration CI |
| Redis outage, DLQ, stale recovery and concurrent-claim tests | CODE EXISTS | PASS — integration CI |
| Crash after XADD, worker crash after WebSocket send, pending reclaim and duplicate suppression | CODE EXISTS | PASS — deterministic PostgreSQL + Redis fault-injection CI |
| Crash-injection, reverse-proxy, backup/restore, load test, isolated staging | NOT IMPLEMENTED | BLOCKED |

## Required architecture

1. **Transactional event acceptance**
   - Insert `events` and `outbox` rows in one PostgreSQL transaction.
   - Enforce per-project idempotency with a database unique constraint. Reuse of the same key with a different event type or payload returns HTTP 409.
   - Do not publish to Redis from the HTTP request handler.
   - Return accepted/queued only after the database transaction commits.

2. **Outbox publisher**
   - Claim due rows in a short transaction using `FOR UPDATE SKIP LOCKED`.
   - Persist a lease owner/token and lease expiry before releasing the transaction.
   - Publish to Redis Streams outside the DB transaction.
   - Mark published only after Redis acknowledges XADD.
   - On crash after XADD but before marking published, duplicate publication is possible: delivery is at-least-once, not exactly-once.
   - All retry, stale-event recovery, and manual replay paths must enqueue/re-arm Outbox rows. No direct XADD from replay/requeue code.
   - Existing queued, queue_error, and legacy processing events are backfilled during migration; run this only after stopping old API/worker processes to avoid overlap, then verify against a copy of the previous schema before rollout.

3. **Worker concurrency**
   - Claim an event atomically in PostgreSQL before dispatch.
   - Use a processing lease with owner token and expiry; only the current lease owner may finalize the attempt.
   - Acknowledge the Redis message only after the database state transition is committed.
   - Reclaimed/duplicate Redis messages must be safe and idempotent.
   - A worker crash after WebSocket delivery but before DB commit may cause duplicate delivery. Consumers must use `event_id` for deduplication.

4. **Database migrations**
   - Use the version table `schema_migrations` and versioned migration identifier.
   - Run schema changes in a one-shot Compose migration service, not application startup.
   - Protect migration execution with a PostgreSQL advisory lock.
   - The current migration runner uses SQLAlchemy metadata bootstrap plus explicit idempotent SQL. It is a minimal in-repository migration mechanism, not Alembic.
   - Validate both an empty database and an upgrade from a database created by the previous branch before release.

5. **Compose readiness and secrets**
   - PostgreSQL and Redis have healthchecks.
   - API and Worker depend on healthy PostgreSQL/Redis and successful migration completion.
   - Database URLs and API key are externally supplied; no embedded default database password.
   - Database/Redis ports are not published; API binds to loopback by default.
   - Persistent named volumes are configured.

6. **WebSocket authentication**
   - Permanent API key in the WebSocket URL is replaced with a 45-second, single-use ticket.
   - Store only the SHA-256 ticket hash; enforce expiry, project binding and one-time consumption with an atomic database update.
   - Uvicorn access logging is disabled in Compose. Any reverse proxy must also redact the ticket query parameter.
   - Remote deployments still require TLS.

## Acceptance tests (must be real integration tests)

- Concurrent duplicate event submissions create one Event and one Outbox row.
- Redis unavailable after event acceptance: event remains durable and publishes after Redis returns.
- Publisher crash after XADD but before marking published: duplicate is tolerated and worker processing remains idempotent.
- Two workers race for the same event: only one obtains the active processing lease.
- Worker crash while processing: lease expiry permits recovery.
- Replay and stale recovery use Outbox only.
- Migration runs on an empty database and upgrades the previous schema, including legacy queue_error backfill.
- Two migration runners serialize through the PostgreSQL advisory lock; verified by an integration test.
- Compose waits for healthy dependencies and successful migrations.
- WebSocket ticket expires, cannot be reused, and cannot cross project boundaries.
- Reverse-proxy access logs redact the WebSocket ticket.

## Explicit non-goals

- Exactly-once delivery.
- Guaranteeing a browser is connected or receives a WebSocket message.
- Treating WebSocket send success as business-level acknowledgement.
- Deploying to production or provisioning paid infrastructure.

## Release gate

Ten PostgreSQL+Redis integration tests, legacy schema backfill, concurrent migration runners, static compilation, Compose YAML structure, whitespace checks, and full Compose image build/startup with migration exit-code and API health verification passed in GitHub Actions. Production-ready status remains blocked until production reverse-proxy log review, backup/restore, load testing, multi-node failover, and an isolated staging test matrix pass. The crash tests are deterministic fault injection; they do not substitute for host-level termination or power-loss testing.
