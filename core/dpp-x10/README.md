# SAMURAI DPP-X10 — P1 Identity & Registry

Status: isolated implementation slice; no runtime/API integration and no production deployment.

## Scope

- Product identity using opaque generated passport IDs.
- Strict product snapshot validation.
- Immutable version records with SHA-256 hash chaining.
- Optimistic concurrency through a store compare-and-append contract.
- Full-history verification on every read.
- PostgreSQL transactional adapter and repeatable schema migration.
- Real PostgreSQL integration test in CI.

## Store contract

A production adapter must implement:

- `createPassport({ passport, version }) -> { ok: boolean }` atomically.
- `getPassport(passportId) -> { passport, versions } | null` from one consistent database snapshot.
- `appendVersion({ passportId, expectedVersion, version }) -> { ok: boolean }` atomically, only when the current version equals `expectedVersion`.

`postgres-store.js` uses an injected node-postgres-compatible Pool. It does not create connections, load credentials, or provision a database itself. Apply `migrations/001_dpp_registry.sql` separately with a migration role. The adapter uses SERIALIZABLE transactions for writes, a row lock on the passport head, and REPEATABLE READ for consistent reads. Conflicting concurrent writers fail closed.

The in-memory adapter is test-only. It is not durable and must not be used in production.

## Integrity model

Each version hash is SHA-256 over deterministic JSON serialization of the immutable version payload. Version N links to the content hash of version N-1. Reads verify every version, predecessor links, and the passport head.

The serializer is a constrained deterministic JSON serializer for this module. It is not advertised as a complete RFC 8785 implementation. Do not exchange these hashes with systems that expect JCS/RFC 8785 until a separately tested standards-compliant implementation is adopted.

A hash chain detects content changes when a trusted head is retained. It does not independently prevent a complete database rollback or prove the truth of product claims. Independent anchoring belongs to a later Witness integration.

## Privacy and trust boundaries

- No owner name, address, phone, account number, or public access token is stored in the P1 snapshot.
- Identifier values (including VIN or serial) may still be sensitive. Do not expose them through a public endpoint without an explicit access policy.
- A valid hash proves consistency with stored bytes, not product authenticity.
- The actor ID is an asserted identifier in P1; cryptographic issuer identity and signed claims are out of scope.
- The PostgreSQL append-only trigger blocks ordinary UPDATE/DELETE operations on version rows. A database owner or superuser can disable it. Production requires restricted roles, backups, monitoring, and independent rollback protection.

## Migration and database permissions

Apply `migrations/001_dpp_registry.sql` using a migration role. The application role should receive only the minimum required SELECT/INSERT permissions and narrowly scoped UPDATE permission for the passport head row. Do not grant UPDATE/DELETE on `passport_versions`.

The CI integration test uses an ephemeral PostgreSQL 16 service and a pinned transient `pg@8.16.3` driver. It applies the migration twice, creates and appends versions, races concurrent writers, checks append-only trigger enforcement, reconnects with a fresh Pool to confirm committed data remains readable, and simulates privileged row tampering to verify fail-closed reads.

A fresh Pool reconnect is not a PostgreSQL server crash/restart test. CI does not provision or connect to any production database.

## Tests

From `core/`:

```bash
npm test
```

Without `DATABASE_URL`, the live PostgreSQL integration test is skipped. With `DATABASE_URL` and `pg@8.16.3` installed, the integration test runs against that database. Use a disposable test database only: the migration creates the `samurai_dpp` schema and the integration test uses privileged trigger controls to simulate tampering.

## P1.2 — Transactional Witness Outbox

Migration `migrations/002_witness_outbox.sql` adds a durable PostgreSQL outbox. Passport creation and version append insert the corresponding immutable event in the same database transaction as the passport/version rows. Therefore a committed passport version cannot exist without its outbox event in this database, and a rolled-back passport transaction cannot leave a phantom event.

Outbox dispatch uses bounded `FOR UPDATE SKIP LOCKED` claims with leases. Expired PROCESSING leases can be reclaimed after worker failure. Event identity is deterministic (`passportId#version`), and the unique passport/version constraint prevents duplicate event creation. Event identity and payload are protected by a database trigger; delivery status and receipt metadata remain mutable.

The reconciler accepts an injected Witness adapter with three required operations: `inspect({ event })`, `attest({ event })`, and `verifyReceipt(receipt, { event })`. A receipt is recorded as ANCHORED only if the adapter's cryptographic verifier returns exactly `true`. Witness rollback signals become ROLLBACK_DETECTED; divergence or invalid receipts become CONFLICT; transient adapter errors return the event to PENDING. Unknown protocol states fail closed.

### Critical boundary

This is a durable outbox in the DPP PostgreSQL database, not yet an independently durable Witness deployment. The adapter contract is not a verified production adapter for the P0.7.6 witness protocol. No network endpoint, authentication, TLS/mTLS, witness PostgreSQL adapter, independent backup/restore protection, key provisioning, worker process, retry scheduler, or runtime/API integration is included. Until a separately deployed Witness with durable monotonic storage is connected and its receipt verifier is tested against the actual P0.7.6 receipt schema, P1.2 events remain PENDING and the passport must not be represented as externally ANCHORED or VERIFIED.

The outbox cannot by itself prevent rollback of the DPP database. Its value is that, once an independent Witness has durably retained a receipt, a restored older DPP database can be detected during reconciliation. The independent witness must survive a rollback of the DPP database and must not share its backup/restore trust domain.
