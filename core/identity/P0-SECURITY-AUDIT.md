# SAMURAI Identity X10 — P0 Security & Correctness Audit

Date: 2026-12-15
Original audit base: `fbfcbfc67316af67af2bafe9524590c28404a48f`
Audited feature head (source branch): `377ecb15cfcef1804da5849475bed49be0c865a4`
Isolated audit branch: `audit/identity-p0-hardening-v1-20261215`
Last executable code change: `b711e93d0fe9076636c668e189941ac26ee65dc3`\nAudit/report snapshot: `1a7a0af867aae5c5214986f2c762090632ef440a` (documentation-only commits followed the tested code head)
Pull request: https://github.com/smokblack999-a11y/Brand_Samuray-/pull/273 (Draft; not merged)

## Scope and evidence

The original source review inspected the seven files changed between the stated base and feature head:
- `core/identity/ARCHITECTURE.md`
- `core/identity/README.md`
- `core/identity/TRUST-INCIDENT-ENGINE.md`
- `core/identity/store.js`
- `core/identity/store.test.js`
- `core/test/webapp-auth.test.js`
- `core/webapp-auth.js`

The isolated audit branch is based on the original feature head. GitHub compare at report snapshot `1a7a0af867aae5c5214986f2c762090632ef440a` reports 12 commits ahead, 0 behind, and 5 changed files. The original feature branch remains unchanged. GitHub reports branch protection disabled for this audit branch; no branch-protection settings have been changed.

## Confirmed findings and patch status

### P0-A — Transaction API accepted asynchronous callbacks
**Original defect:** `transaction(fn)` committed immediately after calling `fn()`, without checking whether the return value was a Promise. Nested calls had no supported contract.

**Patch:** transactions are synchronous-only; async functions, nested calls and returned thenables are rejected. Callback errors roll back the transaction.

**Verification:** VERIFIED by Identity P0 CI run `49394693381`, Node.js 22.13.0. Related async/nesting and rollback tests passed.

### P0-B — Credential lookup was not tenant-scoped
**Original defect:** `getCredential(credentialId)` queried by credential ID alone.

**Patch:** `getCredential({ tenantId, credentialId })` requires both values and the SQL query scopes by both. The insert return path uses the same scoped query.

**Verification:** VERIFIED by CI run `49394693381`; the cross-tenant negative test passed.

**Boundary:** this is repository-level scoping only. It does not authenticate the caller or prove that a supplied tenant ID is trusted. Tenant authorization middleware remains NOT IMPLEMENTED.

### P0-C — Session secret generation was delegated to callers
**Original defect:** `createSession` accepted arbitrary strings; string length did not prove entropy or CSPRNG provenance.

**Patch:** generate 32 random bytes with Node.js `crypto.randomBytes` inside the repository, persist only SHA-256, return the raw base64url secret once.

**Verification:** VERIFIED by CI run `49394693381`; tests confirmed a 32-byte decoded secret, successful lookup, hash-at-rest and revocation.

**Boundary:** callers must deliver the raw secret only over a protected channel and must never log or persist it.

### P1-A — Migration race during concurrent first initialization
**Original defect:** migration state was read before acquiring `BEGIN IMMEDIATE`, allowing concurrent initializers to race on first database creation.

**Patch:** re-check migration version after acquiring the SQLite write lock.

**Verification:** VERIFIED by CI run `49394693381`; a new multi-process test opened the same uninitialized database from three child Node processes and confirmed migration version 1 exists exactly once.

### P0-D — Telegram initData replay/session model is incomplete
**Evidence:** `core/webapp-auth.js` validates Telegram HMAC, timestamp freshness and future skew. The configured default maximum age is 86,400 seconds (24 hours). There is no durable replay ledger and no first-party server session exchange.

**Important integration constraint:** the current Core applies `requireWebAppAuth` to multiple Mini App API calls (including media and location). The same Telegram initData is legitimately reused across requests. A naive “consume initData on first request” replay cache would break valid follow-up requests.

**Status:** NOT IMPLEMENTED / BLOCKED. Correct design requires a one-time initData-to-server-session exchange, atomic replay tracking at exchange time, then short-lived/revocable server-session authentication for subsequent requests. Freshness policy and session transport/CSRF controls must be specified before implementation. Do not treat the current 24-hour initData validation as sufficient authority for sensitive operations.

### P0-E — Tenant authority and tenant registry are not implemented
**Evidence:** `tenant_id` is caller-supplied. The current schema has tenant-scoped composite constraints for user-role relationships but no tenant registry, tenant lifecycle, trusted tenant resolver or authorization middleware.

**Status:** BLOCKED. Adding a `tenants` table alone is insufficient. Tenant identity must be derived from an authenticated principal, and each resource operation must enforce tenant + role + resource + action. Deny by default.

### P0-F — Runtime compatibility is unresolved
**Evidence:** Identity requires Node.js >=22.13.0 and uses `node:sqlite`. `core/package.json` still declares Node.js >=20. The inspected Core Dockerfile uses a Node 22 image, but the actual production runtime/version and deployment topology have not been independently verified.

**Status:** BLOCKED. Identity remains unconnected to Core routes. Do not raise the whole Core engine requirement or enable Identity until the real deployment runtime and operational constraints are verified.

### P0-G — SQLite operational protection and recovery
**Patch:** on POSIX, the repository rejects a parent directory that grants group/other permissions; it does not silently chmod an existing shared directory. The DB file is set to 0600. The private directory protects SQLite WAL/SHM sidecars.

**Verification:** VERIFIED by CI run `49394693381`; permission tests passed for the database/sidecars and for refusing a shared 0755 parent directory.

**Remaining:** no WAL-aware backup/restore test, encrypted backup policy, encryption-at-rest mechanism or operational host/key access boundary has been verified. Backup/restore remains BLOCKED.

### P1-B — Audit triggers are not tamper-proof
**CODE EXISTS:** SQLite triggers reject ordinary application UPDATE/DELETE of audit events.

**NOT IMPLEMENTED:** independently verifiable signed checkpoints, protected external retention and resistance to privileged offline modification. SQLite triggers do not protect against a privileged operator who can alter the database file or schema.

## Other confirmed implementation boundaries

- WebAuthn credential metadata exists; registration and assertion ceremonies are NOT IMPLEMENTED.
- OAuth/OIDC, PKCE, token rotation, RBAC/ABAC middleware and account recovery are NOT IMPLEMENTED.
- Session rotation is NOT IMPLEMENTED.
- Trust & Incident Engine is design only.
- Identity store is not connected to Core routes.
- No production Identity routes are enabled.

## Validation status

- Original feature branch: VERIFIED unchanged by the audit work.
- Audit branch comparison: VERIFIED — audit branch is ahead of the original feature head, 0 commits behind, with 5 changed files. Branch protection is disabled.
- PR #273: VERIFIED open, Draft, unmerged.
- Current code validation: VERIFIED — run `49394693381` on code head `b711e93d0fe9076636c668e189941ac26ee65dc3`, Node.js 22.13.0, 10 tests passed, 0 failed.
- Documentation reconciliation commit: `0291421fab614d6208bf855f7a12d110f60bbf09`; a follow-up Identity P0 run was triggered and its result is tracked separately from the code-head test result.
- Migration concurrency test: VERIFIED in that CI run.
- SQLite POSIX directory/file permission tests: VERIFIED in that CI run.
- Core CI PR run `49395021940`: unit tests PASSED and Docker image build PASSED; OpenAI smoke was SKIPPED. X22 CI PR run `49395021939`: unit tests PASSED. These ran on a PR snapshot after the last executable code change (`b711e93d0fe9076636c668e189941ac26ee65dc3`); subsequent audit-branch changes were documentation-only.
- Android debug APK build: passed on that same ancestor commit; it is not evidence of Identity integration or deployment.
- Telegram one-time exchange/replay/session lifecycle: NOT IMPLEMENTED.
- Trusted tenant resolver and authorization middleware: BLOCKED.
- Production runtime compatibility: BLOCKED.
- WAL-aware backup/restore: NOT VERIFIED.
- Production integration/deployment: NOT IMPLEMENTED.

## Next priorities — maximum 3 active

1. **Tenant authority contract:** define authenticated principal, trusted tenant resolution and tenant/resource/action authorization before adding a tenant table or exposing routes.
2. **Telegram session exchange:** design a one-time initData exchange and durable atomic replay record, then issue a revocable first-party session for subsequent Mini App requests.
3. **Operational recovery:** specify and test WAL-aware backup/restore and verify the actual target Node/filesystem/runtime before integration.

No merge, deployment, secret rotation, paid service, or change to the original feature branch was performed.
