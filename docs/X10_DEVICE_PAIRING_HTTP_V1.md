# X10 Device Pairing HTTP V1

## Routes
All routes are mounted under `/api/x10/devices`.

| Method | Path | Authentication |
|---|---|---|
| POST | `/pairing/challenge` | Owner Ed25519 signature + HTTPS |
| POST | `/pairing/proof` | P-256 device proof-of-possession; IP rate limit |
| POST | `/pairing/approve` | Owner Ed25519 signature + HTTPS |
| POST | `/pairing/status` | Owner Ed25519 signature + HTTPS |
| POST | `/:deviceId/revoke` | Owner Ed25519 signature + HTTPS |

## Trust sequence
1. Authenticated owner requests a challenge. Core binds it to `req.ownerAuth.ownerId`; request JSON cannot select the owner.
2. Android submits its device UUID, X.509 SPKI P-256 public key and proof signature.
3. Core reconstructs the exact identity envelope from the persisted challenge and verifies the signature.
4. Owner explicitly approves the verified challenge using a fresh owner-signed request.
5. Core atomically registers the device and consumes the challenge.
6. Owner can inspect challenge state and revoke only devices approved by that same owner identity.

## Operational controls
- HTTPS is required by default for owner-authenticated routes.
- Owner routes have process-local IP rate limiting plus the existing durable owner request replay ledger.
- Device proof submission has a separate process-local IP rate limit.
- Request bodies use exact field allowlists.
- Responses use `Cache-Control: no-store`.
- If owner auth or the device trust store is not configured, routes fail closed with HTTP 503.
- Device trust SQLite is created only when owner auth is configured. Override its location with absolute `SAMURAI_DEVICE_TRUST_DB_PATH`; default is `core/data/device-trust.sqlite`.

## Not enabled by this change
- No device command execution, dispatcher integration, or Android network client.
- No remote device control is activated by successful pairing.
- No multi-host rate limiting, WAF, StrongBox attestation, or hardware-backed key guarantee.
- No physical Samsung A54 pairing test.
