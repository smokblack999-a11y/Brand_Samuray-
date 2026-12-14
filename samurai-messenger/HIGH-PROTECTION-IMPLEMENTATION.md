# SAMURAI Messenger — HIGH PROTECTION implementation record

Date: 2026-12-14
Status: implementation in progress; NOT production-ready.

## Scope and safety rule

This branch is based on `feat/samurai-messenger-production-v1` and is isolated from `main` and the existing Messenger branch. The current shared-passphrase encryption prototype is not an approved HIGH PROTECTION protocol. Do not describe the product as audited E2EE or release it for sensitive conversations until the cryptographic engine, device identity verification, and two-device acceptance gates are complete.

No existing branch was overwritten or merged.

## Repository audit — verified source state

Audited source files:

- `android/app/src/main/java/com/samuraios/app/messenger/ConversationCrypto.kt`
- `android/app/src/main/java/com/samuraios/app/messenger/SecureStore.kt`
- `android/app/src/main/java/com/samuraios/app/messenger/MessengerApi.kt`
- `android/app/src/main/java/com/samuraios/app/messenger/MessengerActivity.kt`
- `samurai-messenger/service/src/security.js`
- `samurai-messenger/service/src/server.js`
- `samurai-messenger/db/migrations/001_initial_schema.sql`
- `samurai-messenger/PRODUCTION-ACCEPTANCE.md`
- `samurai-messenger/service/test/security.test.js`
- `samurai-messenger/service/test/server.integration.test.js`

### Findings

| Area | Evidence-based finding | Status |
|---|---|---|
| Android message cryptography | `ConversationCrypto.kt` derives a single conversation key with PBKDF2-HMAC-SHA256 (180,000 iterations), uses the conversation UUID as salt, and encrypts with AES-GCM. Both participants manually share the same passphrase. | CODE EXISTS — NOT acceptable as the HIGH PROTECTION E2EE protocol |
| Forward secrecy / ratchet | No per-message ratchet, authenticated prekey exchange, managed identity keys, or post-compromise recovery is implemented in this client flow. | NOT IMPLEMENTED |
| Peer identity verification | No safety-number or QR fingerprint verification tied to cryptographic identity keys. | NOT IMPLEMENTED |
| Android local storage | `SecureStore.kt` uses Android Keystore AES-GCM to encrypt values held in SharedPreferences. It does not yet provide explicit device-authentication policy, StrongBox verification, or a tested recovery path for invalidated keys. The parent branch removed unreadable values on authentication failure; this branch now preserves encrypted bytes, detects unreadable records at launch, and displays a recovery hold. Actual key recovery/export/restore and device tests remain absent. | CODE EXISTS — PARTIAL; validation pending |
| API message storage | The database stores opaque ciphertext, nonce, and protocol version, not a plaintext message-body column. This is only a storage property; it does not prove that the client encryption is secure E2EE. | VERIFIED IN SCHEMA |
| Authentication | Before this branch, access JWTs were validated by signature and expiry but were not bound to a live database session. Revoking a refresh token did not immediately invalidate an already-issued access token. | FIXED IN THIS BRANCH — CI PENDING |
| Device lifecycle | Device and session tables existed, but there was no owner-facing device list/revocation API. | API ADDED IN THIS BRANCH — CI PENDING |
| WebSocket authentication | Before this branch, WebSocket upgrade validated JWT signature/expiry only. | FIXED IN THIS BRANCH — CI PENDING |
| Offline data | A local outbox exists, but an end-to-end ordering/replay/recovery proof has not been completed. | CODE EXISTS — ACCEPTANCE PENDING |
| Deployment | No verified production host/domain, production database, TLS deployment, monitored backups, or release key was established by this audit. | NOT VERIFIED |
| Physical-device acceptance | Two-account API integration tests are not proof of two physical Android devices. | NOT IMPLEMENTED |

## Changes in this branch

### 1. Session-bound access tokens

Access JWTs now contain a required `sid` claim referencing the exact database session. Token issuance rejects a missing or malformed session ID. HTTP authentication checks that:

- the session belongs to the token subject;
- the session is not revoked;
- the session has not expired;
- the associated device belongs to the same user and is not revoked.

Consequences:

- refresh rotation invalidates the old access token immediately;
- logout invalidates access tied to the revoked session;
- logout-all invalidates all access tokens tied to those sessions;
- requests fail closed if the session or device is missing/revoked.

### 2. Session-bound WebSocket authentication

WebSocket upgrades now require a database-confirmed active session/device, not merely a valid JWT. Each socket is tagged with the session ID. Logout, logout-all, and device revocation close sockets associated with revoked sessions.

### 3. Device management API

Added:

- `GET /v1/devices` — list only the authenticated user's devices and identify the current device;
- `POST /v1/devices/:id/revoke` — revoke an owned device, revoke its sessions in a transaction, and close its live sockets.

The Android client now sends a stable random installation UUID per account, generated and stored through `SecureStore`; repeat login on the same app installation reuses the same server-side device row. A different installation can present a different UUID. This is a persistent client identifier, not a cryptographic device identity: it is not backed by a device public key, hardware attestation or QR verification. Old clients that omit the ID remain backward-compatible and receive a server-generated row on each login.

### 4. Fail-closed HIGH PROTECTION send gate

The Android chat UI now disables outbound message transmission and automatic outbox flushing until all three runtime requirements are true: a reviewed E2EE engine is integrated, the peer identity is verified, and ratchet state persistence is durable. Existing test history can still be opened through the legacy shared-secret path, but it is explicitly identified as non-HIGH-PROTECTION. The pending outbox is retained locally and is not transmitted through the legacy scheme.

### 5. Encrypted local-data preservation

`SecureStore` no longer deletes a stored encrypted value when authentication or Keystore access fails. It records unreadable entry names, verifies stored values during Messenger startup, and shows a recovery-hold screen rather than treating a failed read as an empty session. The UI warns not to clear app data or reinstall. Recovery itself is NOT IMPLEMENTED; this change preserves bytes and surfaces the state, but it cannot recreate a lost Keystore key.

### 6. Android device-management UI

The home screen links to a device/session screen backed by `GET /v1/devices` and `POST /v1/devices/:id/revoke`. It distinguishes the current entry, revoked entries and other active entries, and requests confirmation before revoking another entry. The client stores a persistent random installation UUID per account and submits it on login/register; the service reuses the matching non-revoked row and rejects a revoked ID. A revoked device ID cannot silently re-enroll. This UUID is not a cryptographic identity and is not proof of physical hardware. Device public-key identity, QR/SAS verification and hardware-backed attestation remain NOT IMPLEMENTED.

### 7. Screen capture prevention

The Messenger activity sets Android `FLAG_SECURE` to block ordinary screenshots, screen recording and app-switcher previews. The app manifest already sets `allowBackup=false` and `usesCleartextTraffic=false`. These reduce common leakage paths but do not protect a compromised or rooted device, external camera capture, or a maliciously modified OS.

### 8. Regression tests

Added tests for:

- mandatory session claim in access JWTs;
- old access-token rejection after refresh rotation;
- access-token rejection after logout;
- device listing and current-device identification;
- immediate invalidation of another device's sessions while preserving the current device.

These tests are CODE EXISTS until the new branch's CI run reports green.

## Target cryptographic architecture

Do not write a new ratchet, key agreement protocol, or custom elliptic-curve implementation.

The Android client must depend on a maintained, reviewed cryptographic implementation behind a SAMURAI-owned adapter interface. The adapter must expose only the operations the app needs:

1. Create/load a device identity and signed prekey material.
2. Publish only public prekey bundles to the service.
3. Establish an authenticated session with a remote device.
4. Encrypt/decrypt messages with a protocol version and authenticated associated data.
5. Rotate message keys and persist ratchet state atomically.
6. Verify peer/device identity using a QR code or safety number.
7. Detect key changes and block/hold messages pending owner confirmation.
8. Support multiple devices without sharing a raw account-wide private key.
9. Export/import cryptographic state only through an explicitly authenticated device-transfer flow.

The server stores public key material, ciphertext envelopes, and the minimum routing metadata required for delivery. It must not receive private identity keys, ratchet secrets, recovery passwords, or plaintext message bodies.

### Library selection gate

The first candidate to prototype is **Matrix Rust SDK `matrix-sdk-crypto` with its maintained `matrix-sdk-crypto-ffi` Kotlin/UniFFI bindings**, not a direct import of low-level primitives:

- The Matrix Rust SDK project describes `matrix-sdk-crypto` as a standalone E2EE state machine with no network I/O and states that the SDK is production-ready and used by Element X.
- Its crypto FFI README explicitly documents Kotlin Android bindings, Android NDK cross-compilation, and packaging the native library into an Android `jniLibs` directory.
- Both the SDK and the crypto FFI crate identify Apache-2.0 licensing.
- The current crypto state machine includes device identity, verification, QR/SAS and encrypted SQLite store integration in its FFI layer.

This is the best first technical spike because it reduces custom cryptographic code and avoids the currently confirmed JDK 21 / unsupported-external-use concerns of libsignal. However, it is **not a drop-in replacement** for SAMURAI's current Node API: the crypto engine is built around Matrix users, devices, rooms, key uploads/claims and to-device messaging. Adopting it means either implementing the corresponding minimal Matrix-compatible key-management/transport operations in the SAMURAI service or moving the messenger transport onto a compatible Matrix homeserver. That integration surface must be measured in a prototype before approval.

Other candidates:

| Candidate | Verified advantages | Main cost / limitation | Decision |
|---|---|---|---|
| Matrix `matrix-sdk-crypto` + `matrix-sdk-crypto-ffi` | Apache-2.0; Kotlin bindings maintained with the SDK; standalone crypto state machine; Android NDK build guide; QR/SAS and encrypted store components | Matrix-specific device/room/key-service semantics; Rust + NDK native build and ABI packaging | FIRST SPIKE |
| `vodozemac` | Apache-2.0; pure Rust Olm/Megolm ratchets; one Least Authority audit reported no significant findings | Lower-level crate; custom Kotlin/JNI/UniFFI and service/device/key workflow still needed | BACKUP CANDIDATE |
| OpenMLS | MIT; implementation of IETF MLS RFC 9420; supports Android target compilation | Android target is documented as CI build-only/unsupported in the repo; custom credentials, delivery and state integration required | GROUP-MESSAGING RESEARCH |
| Signal `libsignal` | Signal protocol including Double Ratchet; Android Java API and native libraries | README says external use is unsupported and API/bridge compatibility can change; official Android build expects JDK 21 while SAMURAI currently uses Java 17; Maven artifact licensing requires a separate legal check | NOT APPROVED |

Sources checked on 2026-12-14:
- https://github.com/matrix-org/matrix-rust-sdk
- https://github.com/matrix-org/matrix-rust-sdk/tree/main/bindings/matrix-sdk-crypto-ffi
- https://github.com/matrix-org/vodozemac
- https://github.com/openmls/openmls
- https://github.com/signalapp/libsignal

No dependency has been added. Approval requires a focused Android arm64 build spike, API compatibility review, licence and transitive-dependency review, persistence/recovery test, and message interoperability test on two devices. Keep the SAMURAI `E2eeEngine` adapter boundary so the UI and transport do not depend on Rust internals.

Signal's current `libsignal` repository documents Java/Android APIs and the Android native artifacts, but its README says use outside Signal is unsupported and that APIs may change without notice. The current README also documents a JDK 21 Android toolchain, while this Android project currently targets Java 17. Maven metadata currently identifies `org.signal:libsignal-android` as AGPLv3. This creates both a support/maintenance risk and a licensing review requirement for a potentially commercial SAMURAI product.

Therefore:

- Signal/libsignal is a candidate for technical evaluation, not yet an approved dependency.
- Do not silently add an AGPL dependency or change the project's JDK toolchain before license/business review and a clean CI compatibility check.
- Keep a SAMURAI `E2eeEngine` adapter boundary so the implementation can use a reviewed library without coupling the UI, API DTOs, or database to library-internal types.
- No custom cryptographic fallback is permitted.

## High Protection key and identity model

- One cryptographic identity per device; device identity is not the same as the account password.
- A device's private identity material remains local and protected by Android Keystore-backed key wrapping where supported.
- The service stores public identity/prekey records with versioning and replacement history sufficient to detect unexpected key changes.
- Every conversation binds to specific recipient-device identities.
- Users can verify a peer using a QR/fingerprint comparison through an independent channel.
- An unverified or unexpectedly changed identity is visibly marked; the client must not silently accept the new identity.
- Key-state persistence must be transactional with message-state persistence. A message must not be acknowledged as safely sent if ratchet state was not committed.
- If a device key is invalidated or local encrypted data fails authentication, preserve the original bytes and report a recoverable error. Never silently delete the only encrypted copy.

## Phone-to-phone transfer architecture

Transfer is a separate security protocol, not an ordinary account login.

### Direct Transfer

1. User starts transfer on the old phone and confirms with device authentication.
2. New phone generates a one-time transfer request and displays a QR code containing only a short-lived pairing identifier and protocol version, not a private key or bearer account token.
3. Old phone scans and confirms the new device identity.
4. Both devices establish a short-lived authenticated encrypted channel using a reviewed transport/key-agreement implementation. Do not implement DIY X25519/HKDF/AES session negotiation.
5. Old phone creates a signed/encrypted transfer manifest listing version, account/device IDs, included chat state, attachment count, and integrity digests.
6. Encrypted transfer package is sent directly over the local channel.
7. New phone imports into a temporary store, verifies authentication tags, manifest digests, identity continuity, and ratchet-state consistency.
8. New phone proves it can decrypt selected locally chosen verification records.
9. Only after explicit user confirmation may the owner retire the old device. A failed transfer leaves the old device unchanged.

### Encrypted Vault

- Versioned archive format with authenticated encryption and an explicit KDF identifier/parameters.
- Use a high-entropy recovery secret, or a carefully calibrated memory-hard KDF for a user password; never use the conversation UUID as a password salt.
- Encrypt the manifest and all contents; authenticate archive version, lengths, file names, and metadata as associated data.
- Exclude bearer access/refresh tokens. Restore must register a new session/device.
- Test wrong password, archive tampering, truncation, duplicate import, interrupted import, and low-storage conditions.
- Do not upload vault contents to the SAMURAI server as a default behavior.

### Recovery semantics

Account recovery and message-history recovery are different operations. Recovering a login must not magically recover lost E2EE private keys. Without an old device or a previously created valid encrypted vault/recovery package, some old history must remain unrecoverable; do not create server-side plaintext key escrow.

## Release gates

| Gate | Required evidence | Status |
|---|---|---|
| G0 — Session/device revocation | HTTP + WebSocket integration tests pass on this branch | VERIFIED — run 49191545864 PASS (2026-12-14), including refresh-rotation WebSocket closure |
| G1 — Device management | Android UI, current-device handling, revoked-device rejection | CODE EXISTS; stable-ID integration tests PASS in run 49191545864; Android build PASS in run 49191377078; physical-device and cryptographic identity validation NOT IMPLEMENTED |
| G2 — Cryptographic dependency | License, support policy, JDK/NDK, Android ABI, API and update strategy approved | BLOCKED |
| G3 — E2EE protocol | Interop tests, identity verification, ratchet, replay/out-of-order and tamper tests | NOT IMPLEMENTED |
| G4 — Local encrypted persistence | Key invalidation/recovery tests; no silent data deletion | PARTIAL — preservation gate exists; recovery/tests absent |
| G5 — Direct Transfer | Two physical devices; interruption/tamper/wrong-device tests; old device preserved on failure | NOT IMPLEMENTED |
| G6 — Encrypted Vault | Wrong-secret/tamper/truncation/restore/atomicity tests | NOT IMPLEMENTED |
| G7 — Deployment | TLS, secrets, database roles, backups, retention, monitoring and incident procedure | NOT VERIFIED |
| G8 — External security review | Independent review of cryptography, protocol integration, API, mobile storage and transfer | NOT IMPLEMENTED |
| G9 — Release candidate | Signed build + two-physical-device acceptance + all prior gates | NOT READY |

## Next execution order

1. Run the new branch's service CI and repair every regression before extending the surface area.
2. Replace the persistent installation UUID with a cryptographic device identity and device public-key enrollment; add QR/SAS verification and explicit new-device approval.
3. Add tests for SecureStore corruption, Keystore invalidation, preservation and explicit recovery/export; verify the recovery-hold flow on a physical Android device.
4. Complete cryptographic library/license/toolchain evaluation; approve one dependency before integrating it.
5. Implement E2EE identity/prekey/session storage and two-account interoperability tests.
6. Implement Direct Transfer and Encrypted Vault on top of the selected library's supported transfer/key APIs.
7. Perform physical-device tests on two Android devices, then independent security review.

## Current HIGH PROTECTION code-snapshot CI evidence

The code-bearing commit `dc03d47ba38fdc3b655620b96ed34832fb006d1c` was validated by GitHub Actions on 2026-12-14:
- SAMURAI Messenger Service run 49190884707 — PASS, including PostgreSQL migration, unit tests, two-account integration tests and fail-closed startup check.
- Android APK build run 49190884637 — PASS, including Gradle debug build, APK verification and artifact upload.
- Core X22 CI run 49190884770 — PASS.
- Xposed Lab run 49190884654 — PASS.

The code-bearing commit `dc03d47ba38fdc3b655620b96ed34832fb006d1b0` and later snapshots are covered by subsequent CI as follows:
- Latest service PR run 49191545864 — PASS on current source/PR head `ab2f09de57cfdae7fc172ccd0ab9cb2b71af7384`, including PostgreSQL migration, unit tests, two-account integration tests, device-ID reuse/revocation, WebSocket closure on device revocation and refresh rotation, plus fail-closed startup check.
- Android build run 49191377078 — PASS on code snapshot `3e2e0e4a66756e9c2bb6d8fc4e5c8b470f028743`, including per-account installation UUID client code, `FLAG_SECURE`, device manager, recovery-hold UI, and fail-closed send gate. No Android source files changed after this passing build; subsequent changes were service tests/implementation and documentation.
- Core X22 run 49191545857 — PASS on current PR head.
- Earlier full runs also passed: Xposed Lab run 49191377068 and Android/service runs 49191377078 / 49191377062.

The debug APK from run 49191377078 was downloaded and verified locally as an Android package. SHA-256: `3badbaed31c8c5c76f53c2b00bf06d735d802ee396bc44eda6729b51255ebcfd`.

These CI results verify compilation and automated tests for the listed snapshots; they do not prove runtime acceptance on a physical Samsung Galaxy A54, independent cryptographic security, production readiness, or completion of HIGH PROTECTION E2EE.
