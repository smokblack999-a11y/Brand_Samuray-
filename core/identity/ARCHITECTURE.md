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

Phase 1 — isolated identity foundation: SQLite schema/migration v1, repository prototype and test file now exist on this feature branch. Tests have not been executed; configuration validation and production integration remain pending. No production routes enabled.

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
- An isolated SQLite identity repository prototype has since been added under core/identity/store.js. It is not imported by server.js and has no HTTP routes.
- The repository prototype requires Node.js >=22.13.0 with node:sqlite. The Core package still advertises Node >=20; deployment runtime compatibility is unverified.
- Identity repository tests have been authored but not executed; do not treat them as passing.
- docker-compose publishes port 8787; deployment/network exposure must be assessed before production identity endpoints are enabled.
- GitHub source inspection does not execute the test suite or prove production runtime configuration.


## Standards update — 2026-12-14

- WebAuthn Level 3 is the current W3C Recommendation (published 2026-08-25). Use it as the implementation baseline.
- WebAuthn Level 4 is only a First Public Working Draft as of 2026-09-15. Do not treat it as a normative or conformance target.
- OAuth 2.0 Security Best Current Practice is RFC 9700 (BCP 240, 2025-01). Apply it in addition to RFC 6749; RFC 6749 alone is not a sufficient modern security baseline.
- OAuth 2.0 for Browser-Based Applications is RFC 10017 (BCP 212, 2026-08). Include its browser-client threat model where the SAMURAI web panel or Mini App acts as an OAuth client.
- OpenID Connect Core remains the authentication layer over OAuth 2.0. Keep authentication, authorization, and identity proofing as separate concerns.
- NIST SP 800-63-4 is policy guidance. Do not claim AAL conformance, identity-proofing conformance, certification, or compliance based only on architecture or unit tests.

## Additional source audit findings

- Telegram WebApp initData freshness defaults to 86,400 seconds (24 hours) in the inspected implementation. This is a long replay window for sensitive actions.
- The inspected auth_date check rejects stale timestamps but does not explicitly reject timestamps materially in the future.
- The inspected middleware verifies the Telegram HMAC and user ID but does not create a durable first-party session, rotate credentials, or provide per-user/per-resource authorization.
- No single-use initData replay ledger was found in the inspected WebApp auth module.
- Core API routes primarily use one shared CORE_API_KEY. This is service-level access, not per-user RBAC or tenant isolation.
- The inspected JSON lead store provides mutable records and event-key deduplication, not an append-only, tamper-evident incident audit ledger.
- No dedicated incident/case-management module, investigator assignment model, evidence chain-of-custody model, or policy acknowledgement module was found in the inspected Core tree.
- These are findings from the inspected branch source only; they do not prove that no such capability exists in another repository, service, or uninspected branch.

## Security gates before implementation

1. Decide the canonical public origin, RP ID, deployment topology, and reverse-proxy trust model. Do not guess these values.
2. Define account lifecycle, tenant boundaries, admin bootstrap, recovery authority, and break-glass procedure before exposing registration or recovery.
3. Add replay protection and a shorter configurable freshness policy for Telegram WebApp initData before using it as authority for sensitive operations.
4. Introduce explicit authorization checks for tenant, role, resource, and action. Deny by default.
5. Keep incident intake separate from investigation access. Anonymous reporter identity must not be inferred or exposed to investigators unless explicitly collected and legally justified.
6. Treat evidence as sensitive: record hashes, uploader, timestamp, access events, retention, legal hold and export history; never claim that a hash alone proves chain of custody.
7. Make audit events append-only at the application layer, restrict mutation rights, and export signed checkpoints or backups. SQLite alone does not make an audit log immutable.
8. Add privacy notice, retention/deletion policy, access review and incident response process before collecting real employee or customer allegations.

## Scope decision

The first implementation increment should be an isolated SQLite identity foundation and security tests, not a complete OAuth authorization server and not a NAVEX clone. Incident intake/case management should be a separate bounded context with its own access policy and audit model. No new routes are enabled by this document.


## P0 source review — 2026-12-16

The first source review found and patched the following repository-level correctness gaps:

- Session creation now requires an existing active user; session lookup joins the user row and refuses sessions for suspended or disabled accounts.
- WebAuthn credential lookup now requires tenant ID and credential ID together.
- Transaction callbacks are explicitly synchronous; nested transactions use savepoints, and Promise-returning callbacks are rejected.
- Migration state is re-checked after acquiring the SQLite write lock to avoid concurrent first-start migration races.
- Startup rejects a database schema version newer than the code supports.

These changes are CODE EXISTS only until tests execute in the target Node runtime. The repository still has no Identity routes, authorization middleware, WebAuthn ceremony, OAuth/OIDC, recovery, or session rotation. The existing Core package advertises Node >=20 while this isolated module requires Node >=22.13; this mismatch remains an integration gate, not a reason to raise the whole Core runtime requirement before deployment needs are known.
