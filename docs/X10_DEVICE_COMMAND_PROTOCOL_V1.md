# X10 Device Command Protocol V1

Status: **contract only — not connected to transport or Android execution**.

## Purpose

Define one narrow, versioned command envelope shared by the X10 Core and the Android Device Agent. Unknown fields and unknown actions fail closed.

## Envelope

- `schema`: `samurai-device-command/v1`
- `deviceId`, `taskId`, `commandId`: UUIDs
- `sequence`: positive integer; the authenticated transport must atomically consume it per device
- `issuedAt`, `expiresAt`: Unix epoch milliseconds; maximum lifetime 15 seconds
- `action`: `observe | click | type_text | scroll | swipe | emergency_stop`
- `snapshotEpoch`: zero for observe/emergency stop; positive for actions bound to an observed snapshot
- `payload`: exact action-specific object, no additional properties

## Security requirements before transport is enabled

1. Device identity must use a key pair generated in Android Keystore; never embed `CORE_API_KEY` or a shared fleet secret in the APK.
2. Pairing must be explicit, one-time, short-lived and owner-approved. Store only the device public key and revocation state on Core.
3. Every command must be signed by Core; the Android app verifies the signature against a pinned Core public key before dispatch.
4. Every device response must be signed by the device key. Core verifies device identity, task binding and signature.
5. Sequence consumption must be durable and atomic per device. Reject duplicates, gaps outside the protocol policy, expired commands and revoked devices.
6. Bind every command to a task, device, allowlisted package and current observation epoch. Re-check policy on Android immediately before action.
7. Kill switch must revoke pending commands and stop the local executor. Stop state survives process restart.
8. Production transport requires HTTPS with certificate validation. No fallback to cleartext HTTP; no arbitrary host or redirect.
9. No password-field input, arbitrary shell, arbitrary intent, app install, payment, account mutation or message sending in V1.
10. Audit must record command IDs, decision codes and evidence hashes, never raw typed text, credentials or private screen contents.

## Current implementation boundary

`device-protocol.js` validates structure, action payload bounds and time window only. It does **not** authenticate a sender, authorize a task/device relationship, persist or consume sequence numbers, prevent replay, deliver commands, or execute Android actions. Repeated valid envelopes are accepted by this pure validator by design; replay protection belongs to the future authenticated persistence layer.

The existing Android AccessibilityService remains user-enabled, allowlist-gated and explicit-resume-only. This contract does not turn on remote control.
