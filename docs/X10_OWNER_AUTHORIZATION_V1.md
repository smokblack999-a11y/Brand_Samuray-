# X10 Owner Authorization V1

## Purpose

Provide a standalone authorization primitive for high-impact owner operations, including future device-pairing challenge creation and explicit device approval. This layer is deliberately not mounted into Express and does not expose HTTP routes in this PR.

## Trust model

- Core is provisioned with exactly one pinned Ed25519 owner public key through trusted deployment configuration.
- The owner private key remains outside Core and outside the Android APK. It signs each request locally.
- The owner identity is derived from SHA-256(SPKI-DER) of the pinned public key. No caller-supplied ownerId is trusted.
- Signatures use the distinct domain-separated OWNER_AUTH purpose. A DEVICE_PAIRING proof cannot be reused as an owner authorization signature.
- The signed envelope binds schema, audience, owner key fingerprint, request UUID, HTTP method, exact path, SHA-256 digest of the raw request body, issue time and expiry.
- Maximum request lifetime is 30 seconds; bounded clock skew is 5 seconds.
- After signature and request binding validation, the request UUID is consumed transactionally in a durable SQLite ledger. Duplicate request IDs fail closed, including after process restart.

## Request envelope

The signed object has exactly these fields:

- schema: `samurai-owner-request/v1`
- audience: `samurai-core-owner-auth/v1`
- ownerKeyId: SHA-256 fingerprint of the pinned Ed25519 public key
- requestId: UUID v4-style unique request identifier
- method: uppercase HTTP method
- path: exact path, without query string
- bodySha256: lowercase SHA-256 hex digest of the exact raw HTTP body bytes
- issuedAtMs / expiresAtMs: Unix milliseconds

The authorization primitive itself hashes a bounded `rawBody` Buffer (maximum 16 MiB) captured before JSON parsing or serialization. It does not accept a caller-supplied digest for verification. Re-serializing parsed JSON is not equivalent and can change bytes. Query parameters are intentionally excluded from this V1 path contract; routes must either reject query strings or define a future canonical query-binding extension before using this primitive.

## Bootstrap and operations

1. Generate an Ed25519 key pair on an owner-controlled trusted machine.
2. Provision only the public key into Core deployment configuration through a controlled secret/configuration change.
3. Keep the private key in an owner-controlled secure store; do not paste it into chat, source control, environment variables on shared hosts, or the APK.
4. Record the public-key fingerprint out of band and verify it during deployment.
5. Back up the private key securely. Loss of the private key currently requires a separately designed recovery/rotation procedure; this PR does not implement key rotation.
6. Keep the SQLite ledger on persistent storage with restrictive filesystem permissions and backups. Do not place it on an ephemeral filesystem.

## Security boundaries and limitations

- This module does not provide HTTP middleware, TLS, TLS pinning, CSRF protection, rate limiting, browser key storage, hardware-backed signing, owner UI, key rotation, multi-owner quorum, or recovery.
- It does not prove that the deployment configuration itself was provisioned securely.
- It does not authorize tenant/task/action semantics; the route must still enforce resource ownership and exact operation policy after owner authentication.
- A request signature authorizes only the exact method/path/body digest and short time window. It is not a general session token.
- The raw body digest must be computed from exact bytes. The caller must reject ambiguous path normalization, encoded path variants and query strings.
- SQLite replay protection is single-database/single-writer coordination. Do not deploy multiple independent Core replicas with separate ledgers.
- No pairing endpoints are exposed by this PR. Existing static CORE_API_KEY authentication is unchanged.

## Implemented

- Dedicated OWNER_AUTH signature purpose.
- Pinned Ed25519 public-key fingerprint and derived owner identity.
- Strict signed-envelope field and format validation.
- Binding to method, exact path, raw-body digest, audience, key ID and bounded time.
- Durable transactional one-time request ledger with replay rejection.
- Tests for valid signatures, tampering, request substitution, expiry, foreign keys and restart persistence.

## Not implemented

- Production key bootstrap ceremony or key rotation/recovery.
- Express middleware or route integration.
- TLS enforcement, rate limiting, CSRF or client-side signing UX.
- Pairing endpoint exposure, device transport, Android Keystore or command dispatch.
- Physical Samsung Galaxy A54 validation or production penetration test.

This PR is an authorization primitive, not a complete owner login system or a production-ready remote-control channel.
