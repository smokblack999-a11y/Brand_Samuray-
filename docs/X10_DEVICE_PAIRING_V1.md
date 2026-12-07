# X10 Device Pairing V1

## Protocol

1. An authenticated owner session requests a pairing challenge from Core.
2. Core generates a UUID challenge ID, 256-bit random nonce, owner-session binding and short expiry (30–300 seconds). Challenge state is persisted in SQLite as PENDING.
3. The phone generates an Ed25519 key pair locally. The private key must be generated and retained by Android Keystore; it must never leave the device.
4. The phone adds its generated device UUID to the challenge envelope, signs the exact envelope (including that device UUID) with the domain-separated DEVICE_PAIRING purpose, and submits the public key plus signature. Core rejects a proof replayed under a different device UUID.
5. Core verifies the signature using the submitted public key, then stores the public key fingerprint and changes the challenge to PROOF_VERIFIED. This is proof of possession, not yet trust.
6. The owner explicitly approves the pending device in an authenticated owner session. Core requires the same owner identity that created the challenge.
7. In one SQLite transaction, Core registers the device ACTIVE and marks the challenge CONSUMED. Duplicate registration, expired challenges, replay and owner mismatch fail closed.

## Persisted challenge states

PENDING → PROOF_VERIFIED → CONSUMED

Expired challenges are rejected by timestamp even if their row remains PENDING. A challenge cannot be consumed twice.

## Security requirements for future HTTP/UI integration

- Derive ownerId from authenticated server-side session state; never accept it from request JSON.
- Pairing challenge creation and approval routes must require owner authentication and CSRF protection where cookie sessions are used.
- Never log the nonce, signature, private key or complete QR payload.
- QR payload must contain only the bounded challenge envelope and an authenticated Core origin; do not put bearer tokens in it.
- Apply rate limits to challenge creation and proof submission.
- The Core origin must be pinned/verified by the Android client; do not accept arbitrary pairing servers.
- Android private key storage must use Android Keystore, preferably hardware-backed where available. Device code must confirm the key is non-exportable.
- Pairing must be performed over authenticated TLS. This module alone does not establish transport identity.
- After approval, command verification must resolve the public key from the trust registry, verify CORE_COMMAND/DEVICE_RESPONSE signatures, enforce task and action approvals, and consume sequence before dispatch.

## Implemented in this PR

- Durable SQLite challenge creation with random nonce and bounded expiry.
- Domain-separated DEVICE_PAIRING signature purpose.
- Device proof-of-possession verification.
- Explicit same-owner approval gate.
- Atomic device activation and one-time challenge consumption.
- Tests for valid proof, invalid proof, owner mismatch, replay/second approval and expiry.

## Not implemented

- HTTP endpoints, owner UI, QR rendering or delivery.
- Android Keystore key generation or Android-side pairing client.
- TLS pinning, transport, CSRF/rate limiting integration.
- Task/tenant authorization, command verification integration or Android action dispatch.
- Physical Samsung Galaxy A54 validation or production security assessment.

This PR adds a pairing state machine and cryptographic proof primitives. It does not yet pair a real phone over a network.
