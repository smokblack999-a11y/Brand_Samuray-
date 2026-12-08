# X10 Core Owner Security Gateway V1

## Scope

This gateway adds a separate owner-authenticated control plane for owner-key rotation:

- `POST /api/x10/owner/key-rotation/stage`
- `POST /api/x10/owner/key-rotation/activate`
- `POST /api/x10/owner/recovery/challenge`
- `POST /api/x10/owner/recovery/complete`

Both routes require the signed owner-request envelope, exact raw-body binding, durable one-time request IDs, and HTTPS. They are separate from the existing `X-API-Key` API surface; this change does not claim that every Core endpoint is owner-authenticated.

## Configuration

Set all three variables to enable the gateway:

- `SAMURAI_OWNER_PUBLIC_KEY_PEM`: pinned Ed25519 owner public key in PEM form. For an environment file, newlines may be represented as `\n`.
- `SAMURAI_OWNER_KEY_ID`: lowercase SHA-256 fingerprint of the Ed25519 SubjectPublicKeyInfo DER bytes.
- `SAMURAI_OWNER_AUTH_DB_PATH`: absolute path to the SQLite owner registry and replay ledger.

If none are set, owner routes fail closed with `503 OWNER_AUTH_NOT_CONFIGURED`. A partial configuration blocks Core startup. The private owner key must remain on the owner's trusted device and is never configured on the server.

Optional limiter variables:

- `SAMURAI_OWNER_RATE_LIMIT_WINDOW_MS`: default 60000, bounded to 1000–3600000.
- `SAMURAI_OWNER_RATE_LIMIT_MAX`: default 10, bounded to 1–100.

The limiter is process-local and keyed by Express client IP. It is a supplemental control, not distributed throttling or DDoS protection.

## Transport requirements

The middleware requires `req.secure === true`. Use direct HTTPS or a trusted TLS-terminating reverse proxy. If the proxy is exactly one trusted hop, configure `TRUST_PROXY=true`; do not enable proxy trust when arbitrary clients can supply forwarded headers. The deployment must ensure that the Core listener is not reachable through an untrusted plaintext path.

## Request authentication

Each request carries:

- `X-Samurai-Owner-Envelope`: base64url-encoded canonical JSON owner-request envelope.
- `X-Samurai-Owner-Signature`: Ed25519 signature using the `OWNER_AUTH` domain.

The envelope binds the active owner key ID, UUID request ID, HTTP method, exact path, SHA-256 digest of the original request bytes, and issue/expiry timestamps. The request lifetime is limited to 30 seconds (with bounded clock skew). The raw bytes captured by Express JSON parser verification are checked before the handler runs. A durable SQLite ledger rejects replayed request IDs.

The gateway applies rate limiting before signature verification. Successful owner authentication is required before either rotation handler executes.

## Stage rotation

The JSON body must contain exactly:

- `envelope`: `samurai-owner-key-rotation/v1` rotation envelope.
- `currentOwnerSignature`: current owner's `OWNER_KEY_ROTATION` signature over that envelope.
- `newOwnerPublicKeyPem`: replacement Ed25519 public key.
- `newOwnerProofSignature`: replacement key's proof-of-possession signature over the same envelope.

A successful request returns HTTP 201 and leaves the replacement key in PENDING state.

## Activate rotation

The JSON body must contain exactly:

- `envelope`: `samurai-owner-key-activation/v1` activation envelope, bound to the staged rotation ID and both key fingerprints.
- `ownerSignature`: current owner's `OWNER_KEY_ROTATION` signature over the activation envelope.

A successful request atomically revokes the old key and activates the staged key. The request itself must still authenticate under the old active key; the replacement key becomes active only after the handler completes the transition.


## Threshold recovery routes

Recovery routes are available only when owner authorization and the recovery manager are configured against the same owner SQLite database.

### Request a challenge

`POST /api/x10/owner/recovery/challenge` accepts exactly:

- `requestEnvelope`: schema `samurai-owner-recovery-challenge-request/v1`, audience `samurai-core-owner-recovery/v1`, active recovery-key fingerprint, UUID request ID, and issue/expiry timestamps.
- `recoverySignature`: signature from that recovery key using the `OWNER_RECOVERY_CHALLENGE_REQUEST` domain.

A holder of one active recovery key must authorize challenge issuance. The request ID is durably consumed in the same SQLite transaction that creates the challenge, preventing replay from consuming additional challenge slots. The existing per-owner challenge caps remain active. The HTTP route also applies a process-local per-IP limit of 3 requests per 15 minutes.

### Complete recovery

`POST /api/x10/owner/recovery/complete` accepts exactly:

- `challenge`: the issued challenge including its random nonce.
- `proofEnvelope`: binds the challenge, old owner key ID, and replacement owner key fingerprint.
- `recoverySignatures`: exactly two signatures from distinct active recovery keys using the `OWNER_RECOVERY` domain.
- `newOwnerPublicKeyPem` and `newOwnerProofSignature`: replacement Ed25519 key and its proof of possession.

The owner-key switch, challenge consumption, sibling-challenge invalidation, and recovery audit row remain in one SQLite transaction. The HTTP route applies a process-local per-IP limit of 3 requests per 15 minutes. Both recovery routes return `Cache-Control: no-store`.

### Recovery limitations

The HTTP routes do not make recovery immune to distributed denial of service. Per-IP limits are process-local; a multi-host deployment needs a shared limiter/WAF or equivalent edge control. Recovery-set enrollment and recovery-key replacement/revocation endpoints are not implemented. Recovery requires one active recovery key to request a challenge and two distinct active keys to complete recovery. Keep all three private recovery keys offline and separately controlled.

## Security limits and status

- Implemented in this PR: production Core route wiring, HTTPS-required middleware, owner request signature verification, raw-body/path/method binding, durable replay rejection, bounded process-local IP rate limiting, strict request-body field sets, key rotation stage/activate handlers, and focused Express integration tests.
- Not implemented: owner recovery HTTP endpoints, pairing endpoints, Android Keystore integration, client-side signing UI, TLS certificate pinning, multi-host replay fencing, distributed rate limiting, external WORM audit, HSM custody, and physical Samsung A54 validation.
- Existing API-key-protected endpoints remain API-key protected. This gateway is not a claim that the entire Core API has moved to owner-key authorization.

Do not expose the owner routes publicly until the deployment's TLS termination and `TRUST_PROXY` configuration have been verified.
