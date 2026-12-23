# SAMURAI GHOST — HIGH PROTECTION audit (2026-12-23)

## Scope and evidence
Audited repository `smokblack999-a11y/Brand_Samuray-`, branch `feat/samurai-ghost-high-protection-v1`, HEAD `10f63e02597ae6a905a28ef39bd8f36df53b49ef`. Compared Messenger implementation files, Android Gradle dependencies/manifest, service tree, and GitHub Actions runs for this HEAD.

## Verified findings

### P0 — current message encryption is not end-to-end session encryption
`ConversationCrypto.kt` derives a per-conversation AES-256 key from a user-entered shared passphrase using PBKDF2-HMAC-SHA256 (180,000 iterations), then encrypts each message with AES-GCM. The conversation ID is used as PBKDF2 salt and AAD. This is authenticated encryption, but it is not a reviewed asynchronous messaging protocol: no authenticated key agreement, no per-device identity key, no prekeys, no Double Ratchet, no forward secrecy, no post-compromise recovery, and no key transparency. Do not label this implementation HIGH PROTECTION or use it for sensitive conversations.

### P0 — fail-closed gate exists but does not yet enforce the send path
`HighProtectionGate.kt` requires three booleans (reviewed engine, verified peer, persisted ratchet state). In `MessengerActivity.kt`, the gate is instantiated with all three values false. The resulting `highProtectionCanSend` value is not referenced by the message send implementation; the current send path still invokes `ConversationCrypto.encrypt(...)` and then `api.send(...)`. Therefore the gate is currently a passive indicator, not an effective transmission barrier. This must be fixed before any HIGH PROTECTION claim.

### P0 — no Signal Protocol implementation dependency is present
`android/app/build.gradle` includes AndroidX, CameraX, Play Services Location, OkHttp and JUnit; no Signal Protocol / audited E2EE engine dependency is present in the inspected dependency list.

### P1 — local secret model
The app asks the user to enter/save a conversation secret. That is manual shared-secret distribution, not verified device-to-device key agreement. A user may paste the same secret through an insecure channel or use a weak/reused secret. Device identity and safety-number verification are not implemented in the inspected code.

### Positive controls observed
- Android manifest sets `allowBackup=false` and `usesCleartextTraffic=false`.
- Messenger activity sets `FLAG_SECURE` in the audited branch.
- SecureStore encrypts stored values with AES-GCM and an Android Keystore AES key; the audited branch preserves unreadable ciphertext rather than deleting it on decryption failure.
- The audited HEAD has successful GitHub Actions runs: Android APK workflow run 49191742833 and Messenger Service workflow run 49191742810. These prove those CI workflows passed for this commit; they do not prove E2EE or two-device security.

## Release decision
**BLOCKED — HIGH PROTECTION is not implemented.** Existing AES-GCM/PBKDF2 code is a prototype message envelope, not a production E2EE protocol. Do not silently migrate old ciphertext or claim interoperability with Signal.

## Required implementation sequence
1. Enforce a fail-closed transmission gate on every send path, including outbox retries. Until an approved engine, verified peer identity and durable ratchet state exist, transmission must be disabled with an explicit UI explanation.
2. Select a maintained, reviewed Android-compatible Signal Protocol implementation and verify its license, artifact provenance, current maintenance, supported protocol version, and API surface before adding it. No guessed dependency coordinates.
3. Define account/device identity: per-device identity key, signed prekey, one-time prekeys, authenticated device registration, QR/safety-number verification, key-change warnings, revocation and multi-device semantics.
4. Implement durable encrypted protocol state with crash-safe transactions and rollback/replay protection. Keep protocol state separate from app session tokens.
5. Change server storage to opaque protocol envelopes and minimal routing metadata; verify no endpoint, log, push payload, analytics event or error trace receives plaintext or private keys.
6. Only then design Direct Transfer / Encrypted Vault / Recovery. Migration must transfer encrypted protocol state under explicit local confirmation; never export Android Keystore private keys as plaintext. New device must be independently authenticated and old-device revocation must be post-verification and user-confirmed.
7. Require unit, property, negative, server integration, offline/replay, restore and two-physical-device tests plus independent cryptographic review before release.

## Non-goals / claims prohibited
- No claim of anonymity, untraceability, screenshot-proof view-once, or protection from a compromised endpoint.
- No DIY ratchet, custom key agreement, or homemade Signal-compatible protocol.
- No automatic server-side recovery of E2EE keys.
- No paid services, deployment, merge to main, or changes to other branches as part of this audit.
