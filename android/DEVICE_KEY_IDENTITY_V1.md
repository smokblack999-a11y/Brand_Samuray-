# X10 Android Keystore Identity V1

## Scope

- Creates a device signing key under Android `AndroidKeyStore`.
- Uses P-256 ECDSA with SHA-256; private key material is not exported by this API.
- Exposes the X.509 SubjectPublicKeyInfo public key and SHA-256 fingerprint.
- Signs bounded caller-supplied canonical bytes with the domain prefix
  `SAMURAI-X10\\0DEVICE_IDENTITY_PROOF\\0v1\\0`.

## Explicit limitations

- This is a local key identity primitive, not device pairing or authentication.
- No HTTP request is sent and no device is registered with Core.
- Core's current device signature helper accepts Ed25519 only. A separate,
  reviewed Core protocol change is required before this ECDSA identity can be
  accepted by the server.
- No attestation challenge or hardware-backed guarantee is asserted. Android
  devices may implement AndroidKeyStore keys in different security levels.
- No automatic key deletion, reset, or software-key fallback is provided.
- The legacy optional `CORE_API_KEY` path is not changed by this PR.

## Verification required

Run Android unit tests and APK build in CI, then test key creation, process
restart persistence, signing, and public-key verification on a physical device.
