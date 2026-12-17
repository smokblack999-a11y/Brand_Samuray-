# SAMURAI Core → Engine identity assertion contract v1

**Status: PROPOSED — NOT IMPLEMENTED.** This document freezes an integration boundary for review. It does not enable Core routes, issue assertions, or provide tenant isolation by itself.

## 1. Security objective

Core is the sole authority for human identity, active sessions, tenant membership and role assignment. Engine is the execution resource server. Engine must not trust a tenant, user, role or permission supplied in a request body, query string, device observation or unsigned header.

A request may enter a tenant-scoped Engine API only with a fresh assertion signed by Core after Core has authenticated the caller and resolved an active tenant membership. Engine independently validates the assertion and applies its own resource/action authorization.

## 2. Token format

- Compact JWS JWT, explicit protected header `typ: samurai-core-engine+jwt`.
- Fixed algorithm: `EdDSA` with an Ed25519 key.
- Required header: `alg`, `typ`, `kid`.
- Reject `none`, every algorithm except EdDSA, unknown `kid`, duplicate JSON member names, malformed base64url, oversized tokens and unexpected critical headers.
- Ignore/reject untrusted key-location headers. Never follow token-supplied `jku` or `x5u`; keys come only from Engine's locally configured trusted key set.
- Core private signing keys live outside Git in a secret manager or owner-only mounted secret file. Private keys must never be returned to clients or written to logs.

Ed25519/JWS EdDSA is specified by RFC 8037. JWT validation follows RFC 8725: fixed algorithm allowlist, issuer/subject/audience checks, explicit typing and mutually exclusive validation rules.

## 3. Required claims

| Claim | Rule |
|---|---|
| `iss` | Exact configured Core issuer identifier; no wildcard or suffix matching. |
| `aud` | Exact resource audience `samurai-autonomous-engine`. |
| `sub` | Stable Core user ID; non-empty and bounded. |
| `tenant_id` | Tenant resolved by Core from authenticated membership, never copied from an untrusted client field. |
| `permissions` | Bounded, unique array of exact Engine permission strings granted by Core. |
| `sid` | Core server-session ID; stable for that session. |
| `jti` | Cryptographically random assertion ID for audit and correlation. |
| `iat`, `nbf`, `exp` | NumericDate values; assertion lifetime at most 60 seconds; clock skew at most 30 seconds. |
| `authz_ver` | Monotonic authorization/membership version for the subject+tenant, to support stale-authorization detection. |

No email, phone number, display name, raw Telegram initData, password, WebAuthn private material or bearer session secret belongs in this assertion.

## 4. Permission vocabulary

Core maps its internal roles to explicit Engine permissions. Engine must not infer permissions from arbitrary role strings.

Initial permission vocabulary:
- `device:mission:create`
- `device:mission:read`
- `device:mission:approve`
- `device:mission:step_approve`
- `device:mission:resolve_unknown`
- `device:agent:enroll`
- `device:agent:revoke`
- `engine:task:create`
- `engine:task:read`
- `engine:task:approve`

The final role-to-permission matrix must be approved and tested before enabling this contract. Deny by default. A user-facing operator role must not automatically receive enrollment, revocation or unknown-outcome resolution permissions.

## 5. Core issuance requirements

1. Authenticate a first-party Core server session. Do not mint Engine assertions directly from raw Telegram initData on every Engine call.
2. Verify the session is unexpired and not revoked; verify the user and tenant membership are active.
3. Resolve tenant membership from trusted server-side state. Ignore client-supplied tenant IDs for authority decisions.
4. Derive permissions from Core's server-side role/authorization policy.
5. Issue an assertion for the exact Engine audience with a maximum 60-second lifetime.
6. Include current `authz_ver`; do not issue if authorization state is ambiguous or unavailable.
7. Return the assertion only over TLS and never log it.
8. Key rotation: publish the new public key before signing with its `kid`; retain the old public key for at least max assertion lifetime + clock skew; then remove it. Emergency key compromise requires immediate key rejection and fail-closed behavior.

## 6. Engine verification and authorization requirements

1. Enforce a configured issuer, exact audience, exact `typ`, fixed EdDSA algorithm and trusted `kid`.
2. Verify the signature before trusting any claim.
3. Validate `iss`, `aud`, `sub`, `tenant_id`, `sid`, `jti`, `permissions`, `authz_ver`, `iat`, `nbf`, `exp`; reject type confusion, duplicate permissions, empty values and expired/future assertions.
4. Reject assertions whose lifetime exceeds 60 seconds or whose timestamps exceed 30 seconds of allowed skew.
5. Enforce route permission and tenant ownership in storage queries, not only in route handlers. Mission, command, observation, evidence, audit and idempotency records must be tenant-scoped.
6. Never accept a tenant override from request data. Derive tenant exclusively from the verified principal.
7. Fail closed if required identity configuration, keys, revocation state or authorization data are unavailable.
8. Do not silently fall back to the legacy global Engine admin token for tenant-scoped production routes.
9. Preserve an auditable actor/tenant/permission/request ID for each privileged action, with secrets and personal data redacted.

## 7. Revocation model and explicit limitation

A self-contained signed assertion cannot provide instantaneous session revocation by itself. With a 60-second maximum lifetime, session disablement or permission removal can remain effective in Engine only after the remaining assertion lifetime plus allowed clock skew, unless an online revocation/introspection mechanism is added.

Before production, choose and test one:
- **Bounded revocation:** enforce 60-second assertion lifetime and document the maximum revocation delay; or
- **Online revocation:** Engine checks a trusted Core session/authorization status endpoint with fail-closed behavior and a bounded cache.

Key compromise is different from user-session revocation: Engine must support immediate local rejection of a compromised `kid`.

## 8. Migration and rollout

- Phase A: implement issuer/verifier libraries and cross-language golden test vectors; no route behavior changes.
- Phase B: add tenant_id and principal/audit fields through additive migrations; backfill only where a trusted mapping exists. Ambiguous legacy rows remain quarantined, not guessed.
- Phase C: protect tenant-scoped routes and storage operations; test cross-tenant read/write/approve/resolve denial.
- Phase D: issue assertions from authenticated Core sessions; verify Core→Engine over TLS in staging.
- Phase E: enable `CORE_ASSERTIONS_REQUIRED` in staging, then production only after the acceptance matrix passes.
- Rollback must disable the new route surface, not silently restore global-token access to tenant data.

## 9. Required tests

- Valid signature; invalid signature; altered payload; unknown/retired `kid`; wrong algorithm; wrong `typ`; missing/wrong issuer; wrong audience; expired/future/overlong token; malformed/oversized token; duplicate claims/permissions.
- Missing/inactive subject, inactive tenant membership, stale `authz_ver`, revoked session and unavailable revocation source.
- Cross-tenant read/write/approve/resolve denial across missions, commands, observations, evidence and audit events.
- Permission matrix tests proving viewer/operator/admin separation.
- Key rotation overlap, emergency key rejection and restart behavior.
- No production fallback to the global API token when assertion enforcement is required.

## 10. Current implementation status

- Core identity storage: isolated foundation prototype; no authenticated Core route/session issuance integration.
- Core assertion signer: **NOT IMPLEMENTED**.
- Engine assertion verifier: **NOT IMPLEMENTED**.
- Tenant-scoped Engine schema and authorization: **NOT IMPLEMENTED**.
- Revocation/introspection: **NOT IMPLEMENTED**.
- Cross-repository golden tests: **NOT IMPLEMENTED**.

**Release gate: BLOCKED until both repositories implement and pass this contract.**

## Standards

- RFC 8725 — JSON Web Token Best Current Practices: https://www.rfc-editor.org/rfc/rfc8725.html
- RFC 8037 — EdDSA for JWS / Ed25519: https://www.rfc-editor.org/rfc/rfc8037.html
- RFC 9068 — JWT Access Token Profile (useful claim/profile guidance; this custom internal assertion is not claimed to be an RFC 9068 OAuth access token): https://www.rfc-editor.org/rfc/rfc9068.html
