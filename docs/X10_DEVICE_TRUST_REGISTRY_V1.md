# X10 Device Trust Registry V1

## Scope

Local SQLite-backed device trust registry and atomic replay ledger for the X10 Core process.

Implemented:
- Ed25519 public-key validation and SHA-256 SPKI fingerprint (keyId).
- Owner-attributed device registration and revocation.
- Durable device status and monotonically increasing per-device sequence.
- Atomic command-ID and (device, sequence) uniqueness in BEGIN IMMEDIATE transactions.
- Expiry rejection before ledger consumption.
- Restrictive database file mode (0600) and SQLite synchronous=FULL.

## Mandatory caller contract

registerDevice() is an owner-approval boundary, not a public registration API. A future HTTP handler MUST authenticate the owner, complete a one-time pairing challenge, prove possession of the device private key, and only then call this method. approvedBy must come from authenticated server-side identity, never request JSON.

Before consumeCommand(), the caller MUST:
1. Validate the command envelope.
2. Resolve the device public key from this registry (never accept a caller-supplied key).
3. Verify the Ed25519 signature with the correct domain/purpose.
4. Confirm device binding to task and tenant.
5. Confirm exact action authorization/approval, package allowlist, snapshot epoch and expiry.
6. Consume the sequence before dispatching the action. A failed dispatch must not make the sequence reusable.

## Not implemented

- Pairing challenge issuance, one-time code delivery, proof-of-possession exchange or owner UI.
- HTTP routes, device transport, Android Keystore key generation or Android-side signature verification.
- Task/tenant authorization, action-digest approvals or package authorization.
- Integration with X10 task dispatcher or Android Device Agent.
- Distributed multi-Core coordination, backup/restore policy, external tamper-evident/WORM audit.
- Physical Samsung Galaxy A54 validation or production security assessment.

## Runtime

Uses Node built-in node:sqlite; no third-party package or paid service is added. Runtime minimum is Node 22.13.0. Node 22 reports the built-in SQLite API as experimental; validate exact Node release and deployment environment before production use.

This is a security primitive, not a live remote-control channel.
