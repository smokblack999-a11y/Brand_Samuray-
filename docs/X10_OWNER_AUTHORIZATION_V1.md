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


## Owner authorization guard extension (stacked follow-up)

The follow-up guard package adds:

- `owner-authorization-config.js`: fail-closed bootstrap from `SAMURAI_OWNER_PUBLIC_KEY_PEM`, `SAMURAI_OWNER_KEY_ID` and absolute `SAMURAI_OWNER_AUTH_DB_PATH`. The configured fingerprint must match the parsed Ed25519 SPKI public key. Private-key PEM is rejected.
- `owner-auth-middleware.js`: verifies bounded canonical base64url envelope headers, raw body bytes, exact URL path, method, signature and secure transport before setting `req.ownerAuth`.
- `createOwnerAuthProtection()`: reuses Core's existing process-local rate limiter. Default is 10 requests per 60 seconds per `req.ip`; configure trusted proxies carefully. This limiter is not distributed and is not a substitute for edge rate limiting.
- Replay ledger expiry cleanup and configurable hard row ceiling (default 250,000; valid range 1–1,000,000). When full, authorization fails closed with `OWNER_LEDGER_CAPACITY` until expired entries can be pruned or operations restore capacity.
- Tests for bootstrap, private-key rejection, fingerprint pinning, middleware HTTPS/path/body/signature checks, replay, rate limiting and ledger capacity.

### Integration contract

Mount the returned protection middleware only on explicitly selected owner routes, after a body parser that captures exact raw JSON bytes into `req.rawBody`. Keep owner routes out of public access until HTTPS termination and trusted-proxy boundaries are verified. The guard rejects query strings and non-canonical URL characters. Never rely on `X-Forwarded-Proto` unless the network prevents clients from reaching Core except through the trusted proxy.

This remains a middleware/configuration package. It is not mounted into `server.js`, and no pairing endpoint becomes reachable in this follow-up. Existing `CORE_API_KEY` routes are unchanged.


## Owner key rotation V1 (stacked follow-up)

The rotation registry is persisted in the same SQLite database as the request replay ledger.

1. **Stage:** the currently ACTIVE owner key signs a short-lived rotation envelope; the proposed new Ed25519 key signs the same envelope as proof of possession. Core stores the new key as PENDING. The old key remains ACTIVE.
2. **Activate:** the old ACTIVE key signs a distinct activation envelope. In one SQLite transaction Core marks the old key REVOKED, marks the pending new key ACTIVE, and consumes the rotation record.
3. **Restart:** the active key registry is loaded from SQLite. The bootstrap public key is used only to initialize an empty registry; it does not silently reactivate a previously revoked key after rotation.
4. **Replay/expiry:** rotation IDs are unique; pending rotations expire after at most five minutes. Activation requires a still-pending matching record and the old key to remain ACTIVE.
5. **Recovery boundary:** this V1 does not implement recovery if the active private key is lost. Recovery requires an offline, owner-controlled re-bootstrap procedure and operational verification; no static API key or APK credential can override a revoked owner key.

The two signatures use the dedicated `OWNER_KEY_ROTATION` purpose. Authorization rechecks the key's ACTIVE state inside the same SQLite write transaction that consumes the request ID, preventing a revoked-key request from racing a rotation commit. Expired pending rotations are retained as EXPIRED audit records and their pending keys are marked REVOKED. This is a code-level state machine only: there is no HTTP rotation endpoint or owner UI, and no production key has been generated or provisioned.
