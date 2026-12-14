# SAMURAI Identity X10 — Architecture and Implementation Gate

Status: design baseline; not production-ready.

## Scope

Build a standalone identity and access-management service for SAMURAI Core. Keep existing API-key and Telegram webhook authentication operational during migration. Do not silently convert existing integrations or weaken their current checks.

## Standards and protocol roles

- W3C WebAuthn Level 3: phishing-resistant public-key authentication and passkey registration/assertion.
- OAuth 2.0: delegated authorization. Use Authorization Code with PKCE (S256); do not introduce implicit or resource-owner-password grants.
- OpenID Connect Core: authentication layer and ID Token semantics on top of OAuth 2.0. OAuth alone is not user authentication.
- NIST SP 800-63-4: risk-based identity proofing/authentication policy guidance. This implementation must not claim NIST certification or a specific AAL without a separate conformance assessment.

## Service boundaries

1. Identity API: registration options, registration verification, authentication options, assertion verification, session issuance and revocation.
2. Credential repository (SQLite): user IDs, WebAuthn credential IDs, public keys, sign counters, transports, backup eligibility/state, timestamps and revocation state.
3. Session/token repository (SQLite): hashed opaque refresh/session secrets, client binding metadata, expiry, rotation lineage, revocation and audit events.
4. Authorization: scopes, roles and resource-level policy checks. Authentication success never grants administrator privileges by itself.
5. OIDC endpoints: discovery, authorization, token, userinfo and JWKS only after issuer/client/redirect URI validation and protocol tests exist.

## Security invariants

- Validate exact HTTPS origin and RP ID; no wildcard origin or permissive suffix matching.
- Generate single-use, short-lived server challenges with cryptographically secure randomness; bind challenge to ceremony, user and expected origin.
- Verify challenge, origin, RP ID hash, signature, user-presence and user-verification requirements, credential ownership and allowed algorithms.
- Treat signature counters as risk signals; do not assume all authenticators maintain monotonic counters.
- Never store private authenticator keys. Store only credential public keys and required metadata.
- Hash opaque refresh/session secrets at rest; rotate refresh tokens on use and detect reuse.
- Enforce short access-token lifetime, exact redirect URI allowlists, PKCE S256, state and nonce validation, issuer/audience checks, and key rotation.
- Apply CSRF protection to browser cookie sessions; cookies must be Secure, HttpOnly and an appropriate SameSite value.
- Rate-limit registration, authentication, token and recovery endpoints; return non-enumerating errors.
- Recovery is a separate high-risk flow with audit trails and revocation of existing sessions/credentials.
- Audit events must not contain passwords, raw tokens, private keys, full authorization codes or sensitive WebAuthn payloads.

## SQLite and operational design

- Use a dedicated SQLite database for identity; do not repurpose the current JSON lead store.
- Enable foreign keys, WAL where supported, busy timeout, parameterized statements and explicit transactions.
- Store database files under DATA_DIR with restrictive filesystem permissions; back up using a consistent SQLite backup mechanism.
- Use schema migrations and a documented rollback/backup procedure before production activation.

## Migration strategy

Phase 0 — read-only audit (completed partially): inspect current API-key middleware, Telegram webhook secret, Telegram WebApp initData validation, data store, deployment exposure and tests.

Phase 1 — isolated identity foundation: SQLite schema, migrations, repository tests, configuration validation and audit log. No production routes enabled.

Phase 2 — WebAuthn Level 3 ceremonies: registration and authentication with strict origin/RP ID configuration, challenge replay tests and authenticator compatibility tests.

Phase 3 — OIDC/OAuth authorization server: Authorization Code + PKCE, OIDC ID Tokens, JWKS rotation, redirect allowlists, refresh-token rotation and revocation.

Phase 4 — integration adapters: opt-in protected routes for Core and admin UI; preserve legacy API-key and webhook paths until explicit migration approval.

Phase 5 — security validation: negative tests, dependency review, protocol conformance tests, CI, backup/restore test and deployment review.

## Acceptance criteria

- No changes to main or existing working branches.
- All new code remains on feat/samurai-identity-x10-v1.
- Zero paid services or infrastructure.
- Unit and integration tests cover invalid signatures, wrong origin/RP ID, challenge replay, expired challenges, credential revocation, token replay, PKCE failures, redirect URI mismatch, CSRF and role escalation.
- Existing Core tests remain green.
- No production enablement, deployment, secret rotation or merge without explicit approval.

## Audit findings at branch base

- Core currently has a shared CORE_API_KEY middleware and Telegram webhook secret middleware.
- Telegram WebApp initData HMAC validation exists, including auth_date age checking and timing-safe hash comparison; it is not a passkey ceremony or durable first-party session system.
- The inspected store.js persists leads to JSON (leads.json), not SQLite.
- No WebAuthn, OAuth or OIDC implementation was found in the inspected Core source.
- docker-compose publishes port 8787; deployment/network exposure must be assessed before production identity endpoints are enabled.
- GitHub source inspection does not execute the test suite or prove production runtime configuration.
