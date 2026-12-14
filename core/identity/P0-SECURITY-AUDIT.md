# SAMURAI Identity X10 — P0 Security & Correctness Audit

Date: 2026-12-15
Audit base: `fbfcbfc67316af67af2bafe9524590c28404a48f`
Audited feature head: `377ecb15cfcef1804da5849475bed49be0c865a4`
Audit branch: `audit/identity-p0-hardening-v1-20261215`

## Scope and evidence

Read-only review of the seven files changed between the stated base and feature head:
- `core/identity/ARCHITECTURE.md`
- `core/identity/README.md`
- `core/identity/TRUST-INCIDENT-ENGINE.md`
- `core/identity/store.js`
- `core/identity/store.test.js`
- `core/test/webapp-auth.test.js`
- `core/webapp-auth.js`

The compare endpoint reported 12 commits ahead, 0 behind, and 7 changed files. The stated head commit exists and is the documentation status-update commit. The branch name exists. Tests have not been executed in this audit environment.

## Confirmed findings on the audited feature head

### P0-A — Transaction API accepted asynchronous callbacks
**Evidence:** `transaction(fn)` called `fn()` and committed immediately without checking whether the return value was a Promise. An async callback could therefore continue after COMMIT and perform writes outside the intended transaction. Nested calls attempted another `BEGIN IMMEDIATE` and had no explicit nesting contract.

**Patch on this audit branch:** synchronous-only contract; reject AsyncFunction callbacks, returned thenables, and nested transactions; rollback on callback errors. Added tests for async/nested rejection and rollback.

**Status:** CODE EXISTS; NOT VERIFIED by runtime tests.

### P0-B — Credential lookup was not tenant-scoped
**Evidence:** `getCredential(credentialId)` selected by credential ID only and returned tenant/user/public-key metadata without requiring tenant context.

**Patch on this audit branch:** require `{ tenantId, credentialId }` and constrain the SQL query by both fields. Added cross-tenant negative test.

**Status:** CODE EXISTS; NOT VERIFIED by runtime tests. This repository check does not replace authenticated tenant context or authorization middleware.

### P0-C — Session secret generation was delegated to callers
**Evidence:** `createSession` accepted a caller-supplied string and only checked its character length. Length is not proof of entropy or CSPRNG provenance.

**Patch on this audit branch:** generate 32 random bytes with Node.js `crypto.randomBytes` inside the repository, persist only SHA-256, return the base64url secret once. Added entropy-length and hash-at-rest tests.

**Status:** CODE EXISTS; NOT VERIFIED by runtime tests. Callers must never log or persist the returned raw secret.

### P1-A — Migration race during concurrent first initialization
**Evidence:** migration versions were read before acquiring `BEGIN IMMEDIATE`. Two processes opening a new database concurrently could both observe a missing migration and the second could attempt a duplicate version insert after waiting for the first.

**Patch on this audit branch:** re-check migration version after acquiring the write lock.

**Status:** CODE EXISTS; NOT VERIFIED with a multi-process concurrency test.

### P0-D — Telegram initData replay protection is absent
**Evidence:** `validateInitData` validates HMAC and timestamp freshness but contains no durable single-use replay ledger. The default freshness window is 86,400 seconds (24 hours).

**Status:** NOT IMPLEMENTED. Do not treat Telegram initData as a one-time credential or as sufficient authority for sensitive operations. A durable, atomic replay store and a product-approved short freshness policy are required. No replay storage was added because the current identity repository is not wired into the auth middleware and no trusted database lifecycle/configuration exists.

### P0-E — Tenant authority and tenant registry are not implemented
**Evidence:** `tenant_id` is caller-supplied. The schema has tenant-scoped composite constraints for user-role relationships but no `tenants` table, tenant lifecycle, trusted tenant resolver, or authorization middleware.

**Status:** BLOCKED. A `tenants` table alone would not fix this; tenant identity must be derived from an authenticated principal and every resource operation must enforce tenant + role + resource + action.

### P0-F — Runtime compatibility is unresolved
**Evidence:** identity store requires Node.js >=22.13.0 and `node:sqlite`; `core/package.json` declares Node.js >=20. No deployment runtime evidence was available.

**Status:** BLOCKED. Do not raise the whole Core engine requirement or enable the identity module until the actual runtime and deployment target are verified.

### P0-G — SQLite operational protection and recovery are incomplete
**Evidence:** database file mode is set to 0600 where supported; directory mode 0700 is requested only when creating a new directory. No verified WAL/SHM permission audit, encrypted backup policy, backup/restore test, or operational key/host access boundary exists in the inspected implementation.

**Status:** BLOCKED. WAL-aware backup/restore and actual deployment filesystem checks are required.

### P1-B — Audit triggers are not tamper-proof
**Evidence:** SQLite triggers reject ordinary UPDATE/DELETE, but a privileged process with write access to the database can alter schema, drop triggers, or modify the file offline.

**Status:** CODE EXISTS for application-level append-only protection; NOT IMPLEMENTED for independently verifiable tamper evidence, signed checkpoints, or immutable external retention.

## Other confirmed implementation boundaries

- WebAuthn credential metadata exists; registration and assertion ceremonies are NOT IMPLEMENTED.
- OAuth/OIDC, PKCE, token rotation, RBAC/ABAC middleware and account recovery are NOT IMPLEMENTED.
- Session rotation is NOT IMPLEMENTED.
- Trust & Incident Engine is design only.
- Identity store is not connected to Core routes.
- No production routes are enabled by this feature.

## Validation status

- GitHub compare: VERIFIED — 12 commits ahead, 0 behind, 7 changed files at the audited head.
- Feature branch existence: VERIFIED.
- Source review of all seven changed files: VERIFIED.
- Patch read-back: pending.
- Node.js unit tests: NOT RUN.
- Full Core test suite: NOT RUN.
- Migration concurrency test: NOT RUN.
- Backup/restore test: NOT RUN.
- Production runtime compatibility: BLOCKED.
- Production integration/deployment: NOT IMPLEMENTED.

## Recommended sequence — max 3 active priorities

1. Complete local/CI verification of the isolated store patch; add concurrent migration tests.
2. Implement durable Telegram initData replay protection only after a trusted DB lifecycle and freshness policy are agreed.
3. Define trusted tenant resolution and authorization contract before adding tenants or connecting Identity to Core/BRAIN/Worker.

No merge, deployment, secret rotation, paid service, or change to the original feature branch was performed.
