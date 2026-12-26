# SAMURAI DPP-X10 — P1 Identity & Registry

Status: isolated implementation slice; no runtime/API integration and no production deployment.

## Scope

- Product identity using opaque generated passport IDs.
- Strict product snapshot validation.
- Immutable version records with SHA-256 hash chaining.
- Optimistic concurrency through a store compare-and-append contract.
- Full-history verification on every read.
- PostgreSQL schema migration with an append-only trigger for version rows.

## Store contract

A production adapter must implement:

- `createPassport({ passport, version }) -> { ok: boolean }` atomically.
- `getPassport(passportId) -> { passport, versions } | null`.
- `appendVersion({ passportId, expectedVersion, version }) -> { ok: boolean }` atomically, only when the current version equals `expectedVersion`.

The in-memory adapter is test-only. It is not durable and must not be used in production.

## Integrity model

Each version hash is SHA-256 over deterministic JSON serialization of the immutable version payload. Version N links to the content hash of version N-1. Reads verify every version, the predecessor links, and the passport head.

The serializer is a constrained deterministic JSON serializer for this module. It is not advertised as a complete RFC 8785 implementation. Do not exchange these hashes with systems that expect JCS/RFC 8785 until a separately tested standards-compliant implementation is adopted.

A hash chain detects content changes when a trusted head is retained. It does not independently prevent a complete database rollback or prove the truth of product claims. Independent anchoring belongs to a later Witness integration.

## Privacy and trust boundaries

- No owner name, address, phone, account number, or public access token is stored in the P1 snapshot.
- Identifier values (including VIN or serial) may still be sensitive. Do not expose them through a public endpoint without an explicit access policy.
- A valid hash proves consistency with the stored bytes, not product authenticity.
- The actor ID is an asserted identifier in P1; cryptographic issuer identity and signed claims are out of scope.
- PostgreSQL append-only trigger protects against ordinary UPDATE/DELETE operations; a database owner or superuser can disable it. Production requires restricted roles, backups, monitoring, and independent rollback protection.

## Migration

Apply `migrations/001_dpp_registry.sql` using a migration role. Grant the application role only the minimum required SELECT/INSERT permissions and narrowly scoped update permission for the passport head row. Do not grant UPDATE/DELETE on `passport_versions`.

## Tests

From the repository's `core/` directory:

```bash
node --test dpp-x10/test/*.test.js
```

The repository Core X22 workflow also runs Node's test discovery from `core/`. No database integration test is included in this slice.
