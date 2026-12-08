# X10 Threshold Owner Recovery V1

Status: CODE EXISTS — isolated recovery primitive, durable per-owner challenge limits, and regression tests. Not production-integrated.

## Design

Recovery uses a pre-enrolled 2-of-3 Ed25519 recovery set. The owner must enroll exactly three independent recovery public keys while the current owner key is still active. Enrollment is signed by the current owner key. The service stores only public keys and their fingerprints.

If the active owner private key is lost:

1. An operator obtains a short-lived recovery challenge from the Core recovery component.
2. Two distinct enrolled recovery keys sign the same canonical recovery proof envelope.
3. The replacement owner key signs the same envelope as proof of possession.
4. Core validates challenge nonce, owner-key binding, expiry, key fingerprints, distinct signers, signatures, and replacement-key proof.
5. A single SQLite transaction consumes the challenge, revokes the previous owner key, activates the replacement key, and writes a recovery audit row.

The signing purpose is domain-separated as `OWNER_RECOVERY`; signatures cannot be substituted for command, device, normal owner-auth, or owner-rotation signatures.

## Security properties implemented

- Exactly three recovery public keys at enrollment; threshold is fixed at two.
- Enrollment requires a signature by the currently active owner key.
- Recovery proof requires two distinct active recovery key IDs.
- Replacement owner key must prove possession of its private key.
- Challenge is random, short-lived, owner-key-bound, and one-use.
- Challenge issuance is transactionally limited to three per owner per 15-minute window, with at most three unexpired pending challenges. Wall-clock rollback fails closed instead of resetting the issuance counter. Counters persist in SQLite and are shared by independent Core instances using the same database. A concurrent four-process regression test verifies that only three challenge issuances can succeed against the shared database.
- Key replacement, winning challenge consumption, and invalidation of sibling pending challenges for the revoked owner share one SQLite transaction.
- Existing owner key is revoked; replacement is the sole active owner key.
- Audit row records old/new key fingerprints, recovery signer IDs, challenge ID, and time.
- No recovery private key is generated, stored, or transmitted by Core.

## Important limits / NOT IMPLEMENTED

- No HTTP endpoints, owner UI, QR/offline recovery ceremony, or notifications.
- No HTTP/IP-level authenticated rate limiting, distributed multi-host throttling, or edge denial-of-service protection. The implemented limit is a durable per-owner SQLite control only.
- No hardware-backed storage, secure element, HSM, or recovery-key custody verification.
- No recovery-set rotation/revocation workflow after enrollment.
- No backup, disaster recovery, tamper-evident external audit, or multi-host coordination.
- No production wiring into `server.js`; no TLS/ingress validation.
- No physical Samsung A54 validation or production key ceremony.

## Operational recommendation

Keep the three recovery private keys on three separately controlled devices or custodians, with encrypted offline backups and a documented owner-approved ceremony. Do not place all three keys on the same phone, in the same cloud account, or in the Core database. Never store recovery private keys in GitHub, the Android APK, environment variables shared with the server, or ordinary application logs.

This is a threshold cryptographic authorization design, not Shamir secret sharing: each recovery custodian retains an independent Ed25519 key and signs the same challenge. A compromised single recovery key is insufficient to replace the owner key, but compromise of two recovery keys is sufficient.

## Validation boundary

The tests use ephemeral keys and a temporary SQLite database. CI success validates the code and regression tests only. It does not establish secure custody, production deployment safety, physical-device operation, or resistance to a compromised host.
