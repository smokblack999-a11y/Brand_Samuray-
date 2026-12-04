# HAMYLION Reliability v3 — implementation contract

Status: design/implementation contract only. This document does not claim that the v3 code is implemented or tested.

Base: `feat/x10thinc-hamylion-v3` at `e7a1756d09b8a1392dd05a3b320cafeb8adeaf8b`.
Working branch: `fix/hamylion-reliability-v3`.
The existing working branch is not modified.

## Required architecture

1. **Transactional event acceptance**
   - Insert `events` and `outbox` rows in one PostgreSQL transaction.
   - Enforce per-project idempotency with a database unique constraint.
   - Do not publish to Redis from the HTTP request handler.
   - Return accepted/queued only after the database transaction commits.

2. **Outbox publisher**
   - Claim due rows in a short transaction using `FOR UPDATE SKIP LOCKED`.
   - Persist a lease owner/token and lease expiry before releasing the transaction.
   - Publish to Redis Streams outside the DB transaction.
   - Mark published only after Redis acknowledges XADD.
   - On crash after XADD but before marking published, duplicate publication is possible: delivery is at-least-once, not exactly-once.
   - All retry, stale-event recovery, and manual replay paths must enqueue/re-arm Outbox rows. No direct XADD from replay/requeue code.

3. **Worker concurrency**
   - Claim an event atomically in PostgreSQL before dispatch.
   - Use a processing lease with owner token and expiry; only the current lease owner may finalize the attempt.
   - Acknowledge the Redis message only after the database state transition is committed.
   - Reclaimed/duplicate Redis messages must be safe and idempotent.
   - A worker crash after WebSocket delivery but before DB commit may cause duplicate delivery. Consumers must use `event_id` for deduplication.

4. **Database migrations**
   - Add an explicit migration framework and versioned migration files.
   - Remove `Base.metadata.create_all()` from application startup.
   - Run migrations as a one-shot Compose service before API and Worker.
   - Migration must be transactional where supported and protected from concurrent migration runners (PostgreSQL advisory lock).
   - Dockerfile must copy migration configuration and migration files into the image.

5. **Compose readiness and secrets**
   - PostgreSQL and Redis must have healthchecks.
   - API and Worker depend on healthy PostgreSQL/Redis and successful migration completion.
   - Require externally supplied database credentials and API key; no insecure defaults.
   - Keep database/Redis ports private unless explicitly required.
   - Use persistent named volumes.

6. **WebSocket authentication**
   - Replace permanent API key in URL with a short-lived, single-use ticket.
   - Store only a ticket hash, enforce expiry, project binding and one-time consumption.
   - Do not log ticket values. TLS remains required outside local development.

## Acceptance tests (must be real integration tests)

- Concurrent duplicate event submissions create one Event and one Outbox row.
- Redis unavailable after event acceptance: event remains durable and publishes after Redis returns.
- Publisher crash after XADD but before marking published: duplicate is tolerated and worker processing remains idempotent.
- Two workers race for the same event: only one obtains the active processing lease.
- Worker crash while processing: lease expiry permits recovery.
- Replay and stale recovery use Outbox only.
- Migration runs on an empty database and upgrades the previous schema.
- Two migration runners do not execute the same migration concurrently.
- Compose waits for healthy dependencies and successful migrations.
- WebSocket ticket expires, cannot be reused, and cannot cross project boundaries.

## Explicit non-goals

- Exactly-once delivery.
- Guaranteeing a browser is connected or receives a WebSocket message.
- Treating WebSocket send success as business-level acknowledgement.
- Deploying to production or provisioning paid infrastructure.

## Release gate

Do not mark production-ready until unit tests, PostgreSQL+Redis integration tests, migration tests, Compose startup tests, and a failure/recovery test matrix pass in an isolated staging environment.
