# X10 P-256 Device Trust and Pairing V1

## What this change does
- Extends the existing SQLite device trust registry to explicitly store `key_algorithm` as `ED25519` or `ECDSA_P256_SHA256`.
- Accepts AndroidKeyStore P-256 public keys as strict unpadded base64url-encoded X.509 SPKI DER.
- Verifies P-256 proof-of-possession with the dedicated `DEVICE_IDENTITY_PROOF` domain and the exact canonical identity envelope.
- Preserves the legacy Ed25519 pairing proof path.
- Requires separate explicit owner approval after proof verification.
- Keeps device registration and pairing state transitions transactional.
- Migrates old SQLite schemas with an Ed25519 default; existing device key IDs are preserved.

## P-256 proof envelope
The Android caller must canonicalize this exact JSON object before calling `DeviceKeyIdentity.sign`:
```json
{
  "schema": "samurai-device-identity-proof/v1",
  "deviceId": "<device UUID>",
  "challengeId": "<challenge UUID>",
  "ownerId": "<authenticated owner identity>",
  "nonce": "<server nonce>",
  "expiresAtMs": 0
}
```
The server reconstructs this object from the stored challenge and submitted device ID. The submitted owner ID is never trusted by the proof endpoint; it comes from the stored challenge created under owner authorization.

## Not included
- No HTTP pairing routes or server wiring in this PR.
- No QR/pairing UI or Android networking.
- No command-signature verification integration or remote command execution.
- No hardware attestation / StrongBox guarantee.
- No multi-host distributed replay fencing or physical Samsung A54 validation.
