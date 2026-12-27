# SAMURAI X10 Enterprise Identity & Assurance

Status: implementation increment 1 — isolated policy evaluator.
Branch: feat/samurai-x10-enterprise-assurance-v1

## Scope of this increment

This increment adds a deterministic, dependency-free authorization policy evaluator beside the existing SQLite Identity Foundation. It does not alter server.js, existing API-key authentication, Telegram webhook authentication, or the identity database schema.

Implemented:
- tenant-bound policy evaluation;
- exact subject, role, resource type, resource ID and action matching;
- scalar ABAC context conditions;
- deny-by-default behavior;
- explicit deny precedence over allow;
- deterministic SHA-256 digest of canonical policy JSON;
- sanitized decision evidence containing policy version/hash and decision coordinates;
- unit tests for tenant isolation, inactive subjects, deny precedence, ABAC, wildcard rejection and evidence minimization.

## Trust boundary

evaluateAccess() is an authorization decision function, not an authentication mechanism.

The caller must construct principal only from a verified authentication context. Never accept principal.id, principal.roles, tenantId, or trusted attributes directly from an untrusted request body or query string.

The evaluator does not establish that:
- an LDAP bind succeeded;
- an OIDC token is valid;
- a WebAuthn assertion is valid;
- the principal's role assignments are current;
- the resource belongs to the caller.

Those facts must be established by trusted adapters and repositories before calling the evaluator.

## Policy semantics

- A policy has schemaVersion: 1, a tenant ID, a version and an array of rules.
- Each rule has a unique ID, effect (allow or deny), a subject selector (userIds and/or roles), exact resourceType, exact resourceId, and exact action.
- Optional attributes require exact scalar equality against trusted request context.
- Wildcard resource IDs are deliberately rejected in schema v1.
- Any matching deny rule overrides all matching allow rules.
- No matching allow rule means deny.
- Tenant mismatch, inactive/invalid principal and malformed request context mean deny.
- Invalid policy configuration throws; callers must fail closed and must not convert configuration errors into allow decisions.

## Evidence contract

The returned decision record contains:
- decision and reason;
- policy version and SHA-256 digest;
- tenant, subject, resource and action identifiers;
- IDs of the decisive matching rules.

It deliberately excludes raw tokens, credentials, secret values and request attributes. A policy digest proves identity of the serialized policy under the canonicalization rules; it does not prove who approved the policy or whether the runtime was trustworthy.

For stronger audit assurance, the caller must persist the decision and policy digest in a separately protected audit system. This module does not sign evidence, provide non-repudiation, or make a local database tamper-proof.

## LDAP / Active Directory integration boundary

No LDAP client or LDAP network call is included in this increment. The connector must be a separate adapter with:
- LDAPS or StartTLS with certificate validation;
- service bind credentials held in a secret manager, not source code or policy JSON;
- safe RFC 4515 filter escaping for user-controlled filter values;
- strict base DN and attribute allowlists;
- stable external subject mapping (directory + immutable object identifier), not email-only matching;
- explicit account-disable and group-change reconciliation;
- bounded connect/read timeouts and fail-closed behavior;
- no automatic privilege grant from directory group names without an explicit mapping policy.

Group synchronization, nested-group semantics and deprovisioning guarantees must be tested against the selected directory implementation before being advertised.

## Deferred work

1. Authentication adapters: LDAP/AD, OIDC/SAML and local break-glass identity.
2. Trusted principal construction and session revocation integration.
3. Role assignment lifecycle and policy administration API.
4. Persistent, transactionally coupled decision audit records.
5. Policy signature/approval workflow and policy rollback.
6. WebAuthn ceremonies and OAuth/OIDC protocol endpoints.
7. AEAD key management and HKDF integration using a vetted cryptographic library.
8. On-prem and air-gapped deployment hardening.

## Verification

Run from core/:

    node --test identity/policy-engine.test.js

The GitHub repository-writing workflow does not execute Node tests. Until the test suite is run in a supported runtime, test status is NOT VERIFIED.
