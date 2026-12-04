# HAMYLION Core V3 — reliability branch

Portable event infrastructure for X10THINC and other projects.

## Implemented in this branch (code present; runtime validation pending)

- PostgreSQL event journal with per-project idempotency constraint;
- transactional event + Outbox persistence;
- leased Outbox publisher using PostgreSQL row locks and Redis Streams;
- at-least-once publication semantics (a crash after Redis XADD can create a duplicate);
- atomic worker processing lease and owner-checked finalization;
- retry and stale-dispatch recovery routed through Outbox;
- dead-letter stream for exhausted worker retries;
- short-lived, one-use WebSocket tickets stored as hashes and bound to a project;
- versioned migration runner protected by a PostgreSQL advisory lock;
- Compose health checks and migration-before-service startup ordering;
- required environment-provided database and Redis URLs; no embedded default database password.

## Local configuration

Copy `.env.example` to `.env` and replace every placeholder. URL-encode special characters in database credentials before placing them in `DATABASE_URL`.

From this directory:

```sh
docker compose up --build
```

The API is bound to `127.0.0.1:8000` by default. Put it behind a TLS-terminating reverse proxy before exposing it remotely. Uvicorn access logging is disabled so WebSocket ticket query values are not written by its default access logger; reverse-proxy logging must also redact the ticket parameter.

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
- The default Compose port binding is local-only. Remote deployment, TLS proxy configuration, backup/restore, monitoring, and secret rotation are deployment responsibilities.

## Verification status

The branch contains implementation code, but PostgreSQL/Redis integration tests, migration-upgrade tests, concurrent-worker tests, Compose startup tests, and failure-injection tests have not yet been executed. Do not treat this branch as production-ready until those gates pass.
