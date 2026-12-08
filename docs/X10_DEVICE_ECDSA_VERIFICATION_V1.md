# X10 Device ECDSA Verification V1

## Scope

Adds a narrowly scoped Core verifier for the AndroidKeyStore identity from X10 Android Keystore Identity V1.

- Accepts canonical unpadded base64url X.509 SubjectPublicKeyInfo DER.
- Accepts only EC P-256 (prime256v1) public keys.
- Verifies SHA256withECDSA over the exact Android domain prefix `SAMURAI-X10\\0DEVICE_IDENTITY_PROOF\\0v1\\0` followed by caller-supplied canonical payload bytes.
- Checks the SHA-256 public-key fingerprint against a separately supplied expected key ID.
- Leaves all existing Ed25519 owner and device envelope helpers unchanged.

## Trust boundary

The caller MUST resolve the public key and expected key ID from an authenticated, revocable device trust registry. Never trust a key supplied beside an untrusted signature. This verifier proves key possession only; it does not pair a device, authorize a task, validate a command envelope, or consume replay state.

## Validation

Tests cover valid P-256 proof, wrong key, fingerprint mismatch, payload tampering, domain/purpose substitution, wrong EC curve, malformed inputs, and payload bounds.

## Not implemented

No pairing/registration endpoint, trust registry integration, transport, Android client wiring, task authorization, replay ledger integration, TLS pinning, hardware attestation, or physical Samsung Galaxy A54 test.
