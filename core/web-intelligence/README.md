# SAMURAI Web Intelligence — local MVP

Status: Core API integration implemented behind API-key authentication and an explicitly configured tenant context. No browser automation or provider is enabled by default.

## Scope

This module provides a local evidence inbox and deterministic supplier-offer normalization. It does not crawl websites, make network requests, execute page scripts, submit forms, or call hosted AI APIs.

## Data flow

1. A future browser adapter captures a user-selected text fragment and its HTTP(S) source URL.
2. The module normalizes the evidence and computes a SHA-256 content fingerprint.
3. The local store deduplicates records and retains a bounded number of entries.
4. Supplier offers can be compared by currency and price.
5. Every extracted offer remains marked `unverified` until a separate verification step records independent evidence.

## Local usage

```js
const path = require("node:path");
const { createLocalStore } = require("./store");
const { compareSupplierOffers } = require("./index");

const store = createLocalStore({
  filePath: path.join(process.env.HOME, ".samurai", "web-intelligence", "evidence.json"),
  maxRecords: 200
});

const result = store.add({
  title: "Supplier product page",
  sourceUrl: "https://supplier.example/catalog",
  selectedText: "User-selected offer text",
  offer: {
    supplier: "Example Supply",
    product: "Industrial fasteners",
    price: 12.5,
    currency: "USD",
    moq: 10,
    leadTimeDays: 7
  }
});

console.log({ duplicate: result.duplicate, count: result.count });
console.log(compareSupplierOffers(store.list()));
```

## Test

From the repository root:

```bash
cd core
node --test web-intelligence/*.test.js
```

## Security boundaries

- Only credential-free HTTP and HTTPS URLs are accepted.
- Page text is stored as inert text. It is never interpreted as code or instructions.
- No cookies, authorization headers, full HTML, or browser storage are collected.
- Single-record and batch writes use a temporary file and atomic rename. The temporary file is created exclusively with owner-only permissions and is fsynced before replacement.
- `addMany()` validates the complete batch before the first write, deduplicates within the batch, and uses one atomic replacement. Batch size is capped at 100 and cannot exceed the configured retention limit.
- Reads reject symlink/non-regular-file targets and validate stored evidence shape, canonical fields, unique IDs, and evidence hashes.
- All `add()`/`addMany()` read-modify-write transactions acquire an exclusive cross-process lock file (`.lock`) before reading existing state. Lock acquisition is bounded (default 5 seconds), ownership is checked on release, and a busy/unknown lock fails closed. A process crash can leave a stale lock; the store deliberately does not auto-delete it. An operator must confirm no writer is alive before removing a stale `.lock` file. Invalid or unknown-version stores fail closed and are not overwritten.
- `integritySnapshot()` returns a deterministic SHA-256 digest, record count, and check timestamp after full record validation. It is useful for change detection and diagnostics, not proof of authenticity.
- The per-record SHA-256 fingerprint detects accidental or unsophisticated record changes; it is not a keyed signature or proof against an attacker who can rewrite both data and hash.
- Local storage permissions are not encryption. Device-level encryption and backups remain the operator's responsibility.
- Supplier data is unverified by default. Price comparisons are meaningful only within the same currency and comparable product/quantity/terms.

## Not included yet

- ScriptCat userscript (browser not selected/verified).
- AI extraction or autonomous browsing.
- Automatic CRM writes or browser automation.
- Cryptographic signatures or immutable external ledger.
- Automatic supplier outreach or form submission.


## Provider registry and evidence pipeline

The isolated provider layer lives in `provider-registry.js` and `evidence-pipeline.js`.

- Providers must declare supported capabilities and implement the matching methods.
- Providers register disabled by default; enabling one is an explicit operator action.
- Calls receive an AbortSignal and have a bounded timeout.
- Search/extract results are validated as a complete batch before persistence.
- The pipeline requires the store's `addMany()` contract and commits each provider result batch in one atomic file replacement.
- Caller cancellation is checked again after provider completion and immediately before synchronous persistence, closing the late-abort window.
- Store batch results are checked against the adapter contract before being returned to callers.
- Captured records retain provider ID and operation provenance; provider-derived records remain `unverified`.
- No provider is bundled or activated by default. SpecStream credentials, network calls, and billing are not configured.

Run the focused tests with:

```bash
node --test web-intelligence/*.test.js
```

The registry is an integration boundary, not a browser or network crawler. Provider implementations must separately enforce SSRF protections, redirect validation, response-size limits, and secret redaction before production use. The local JSON store serializes writers across processes on a shared local filesystem using an exclusive lock file and atomic replacement. Lock semantics on network filesystems are not guaranteed; stale locks require operator recovery. Directory fsync is best-effort and platform-dependent. This is not distributed transaction isolation or a substitute for a transactional database in a multi-host deployment.


## SpecStream adapter (opt-in only)

`specstream-adapter.js` implements the documented SpecStream REST Search API and Extract API. It is registered as a normal provider; the registry still keeps it disabled by default.

- Search uses `GET /v1/web-search` with `speed=fast`; extract uses `POST /v1/extract`.
- Authentication is read from `SPECSTREAM_API_KEY`; the key is sent only to the fixed `https://api.specstream.ai` origin.
- The adapter refuses all calls unless constructed with `allowPaid: true`. No automatic top-up, quote approval, or spend-limit change is performed.
- Search and extract are billed by SpecStream. Its published rates currently state $1 per 1,000 fast searches and $0.80 per 1,000 extracted pages; the account's actual billing/limits must be checked before enabling.
- Extract rejects non-HTTP(S), credential-bearing, local, IP-literal, and DNS-resolved non-public targets. DNS validation is a best-effort client-side guard, not a guarantee about the provider's own resolver, redirects, or infrastructure. Confirm the provider's SSRF controls before production use.
- Redirects from the fixed API origin are rejected; response bodies are bounded; errors do not echo response bodies or credentials.
- Tests use injected fetch/DNS functions. They do not call SpecStream and do not incur charges.

Example (paid calls remain blocked unless every gate is explicitly configured):

```js
const { ProviderRegistry } = require("./provider-registry");
const { createSpecStreamProvider } = require("./specstream-adapter");

const registry = new ProviderRegistry();
registry.register(createSpecStreamProvider({
  allowPaid: process.env.SAMURAI_ALLOW_PAID_SPECSTREAM === "true",
  maxCostUsd: Number(process.env.SAMURAI_SPECSTREAM_MAX_CALL_USD),
  // Implement against current, owner-verified provider pricing.
  estimateCostUsd: async ({ operation, units }) =>
    ownerVerifiedPricing.estimateUsd({ operation, units }),
  // Must return true only after explicit owner approval for this request.
  authorize: async (quote) => ownerApproval.request(quote)
}));
// ProviderRegistry is independently disabled until an operator enables it.
registry.enable("specstream");
```

The adapter requires `allowPaid: true`, a finite `maxCostUsd` (0 < value <= 100), an estimator, and an authorization callback. Each search is estimated as one unit; extraction is estimated by the number of validated URLs. The request is rejected before network access if any gate is missing, the estimate is invalid/over the ceiling, the owner denies it, or the request is aborted during approval.

The estimator is caller-supplied and is not an independent billing meter. Do not treat this per-call ceiling as a substitute for an owner-controlled hard spend cap in the SpecStream account. Do not enable live calls until pricing, account balance, provider limits, and the approval path have been verified by the owner.


## Multi-client tenant authentication

Set `SAMURAI_WEB_INTELLIGENCE_CLIENTS` to a JSON array held in the server's secret environment configuration. Each client must have a unique public key ID, a high-entropy secret (32-128 URL-safe characters), a server-assigned tenant ID, and explicit permissions:

```json
[
  {
    "id": "shop-a",
    "secret": "REPLACE_WITH_A_RANDOM_SECRET_OF_AT_LEAST_32_CHARACTERS",
    "tenantId": "customer-a",
    "permissions": ["read", "write"]
  },
  {
    "id": "auditor-b",
    "secret": "REPLACE_WITH_ANOTHER_RANDOM_SECRET_OF_AT_LEAST_32_CHARACTERS",
    "tenantId": "customer-b",
    "permissions": ["read"]
  }
]
```

Clients send `X-API-Key: sk_<id>.<secret>`. The server hashes the secret at startup, compares digests with constant-time comparison, and attaches an immutable identity from the server-side registry. Tenant headers and request-body tenant values are ignored. Supported permissions are `read`, `write`, `provider:search`, and `provider:extract`; provider execution still additionally requires the provider to be registered and enabled. Unknown permissions and malformed/duplicate client IDs fail startup rather than being silently accepted. The registry is capped at 1,000 clients.

For backward compatibility, when no client registry is configured, the existing `CORE_API_KEY` plus `SAMURAI_WEB_INTELLIGENCE_TENANT_ID` pair continues to map to one tenant with all four permissions. Once a non-empty client registry is configured, the legacy key is disabled for Web Intelligence. Store secrets only in deployment secret configuration; never commit actual client credentials to Git. Rotate a client by issuing a new ID/secret, deploying it, updating the client, then removing the old entry.

This is API-key tenant authentication, not OIDC, SSO, user sessions, or fine-grained per-record ownership. Anyone holding a client's key receives that client's configured permissions. Use TLS, protect deployment secrets, and issue separate least-privilege keys per integration.

## Tenant-scoped storage and Core API

```bash
# Required to enable the Core API tenant context. Use a stable, owner-controlled tenant identifier.
SAMURAI_WEB_INTELLIGENCE_TENANT_ID=customer-001
# Optional; defaults to core/data/web-intelligence
SAMURAI_WEB_INTELLIGENCE_DATA_DIR=/absolute/path/to/samurai-data/web-intelligence
# Optional; defaults to 20 requests per minute
WEB_INTELLIGENCE_RATE_LIMIT_MAX=20
```

Core mounts the versioned contract under `/api/v1/web-intelligence` (the unversioned `/api/web-intelligence` path remains a compatibility alias) and applies the existing `X-API-Key` middleware plus a dedicated rate limiter. The server resolves the tenant from the owner-controlled `SAMURAI_WEB_INTELLIGENCE_TENANT_ID` environment setting; clients cannot select a tenant with a request header or body. If the tenant setting is absent or invalid, the router fails closed with `TENANT_CONTEXT_UNAVAILABLE`.

Each tenant's evidence is stored below a SHA-256-derived directory name, so raw tenant identifiers are never used as path components. On POSIX systems, the storage root and tenant directories are owner-checked and forced to mode 0700; handling fails closed if ownership or permissions cannot be enforced. Separate tenants receive separate local stores and cannot read each other's evidence through the tenant-store API. This is tenant data partitioning plus API-key client identity and endpoint permissions. The server-side client registry maps each API key to exactly one tenant; request headers and body fields cannot override that mapping. OIDC/SSO, interactive user sessions, and user-level membership management are not implemented.

Endpoints:
- `GET /api/web-intelligence/health` — tenant and provider availability (no secrets).
- `GET /api/web-intelligence/evidence?limit=50` — list this tenant's captured evidence.
- `POST /api/web-intelligence/evidence` — manually capture a user-selected evidence record; duplicate content is deduplicated.
- `GET /api/web-intelligence/evidence/:id` — retrieve one tenant-owned record.
- `GET /api/web-intelligence/offers` — compare captured offers; records remain unverified.
- `GET /api/web-intelligence/integrity` — validated store digest and record count.
- `POST /api/web-intelligence/search` and `POST /api/web-intelligence/extract` — invoke only explicitly registered and enabled providers.

The Core JSON parser enforces a 32 KiB body limit on both Web Intelligence paths before route execution; malformed/oversized JSON receives a bounded JSON error response. The in-memory rate limiter has a bounded key table to prevent unbounded per-IP memory growth. Its counters are process-local and are not a distributed quota. The shared registry in `runtime.js` starts empty. Providers remain disabled by default; no SpecStream calls, credentials, or paid activity are configured. Request bodies are capped at 32 KiB by the router, provider results remain bounded by the evidence pipeline, and caller disconnects propagate cancellation. The Core API integration is covered by HTTP-level tests using a local test server and a mock provider.

Caller-supplied evidence IDs and provider provenance are ignored on manual capture; IDs are generated by the trusted normalizer, and manual records cannot self-declare as verified. Duplicate manual submissions return HTTP 200; new captures return HTTP 201. Core writes use an asynchronous lock-wait path so a contended cross-process lock does not block the Node event loop while waiting. The actual JSON read/serialize/fsync/rename commit remains synchronous and bounded by the configured record/text limits. The synchronous store API remains available for local scripts and compatibility.\n\nThe local filesystem backend is intended for a single Core host. It is not a distributed database, and local tenant directory isolation does not replace OS account isolation, encryption at rest, backups, or a production identity provider.

## Hardening pass — compatibility and operational boundaries

- API v1 is the stable contract path; the old unversioned route is retained as an alias. Breaking response/schema changes should be introduced under a new major API version rather than silently changing v1.
- Evidence IDs are generated by the normalizer. Persisted-record validation has an explicit internal preserve-ID mode; caller-supplied IDs cannot collide with stored primary identifiers.
- Manual capture accepts only title, source URL, selected text, capture time, and offer fields. Provider attribution, verification status, and record status are server-controlled.
- Tenant directories must be owned by the Core process user and private to that user on POSIX. This protects against other OS users; it does not protect against a compromised Core process running as the owner.
- API write admission waits asynchronously for the cross-process lock. The current file commit still performs synchronous local filesystem I/O; do not use this JSON backend for high-throughput or multi-host deployments.
- The rate limiter bounds memory use but is process-local. If Core is scaled to multiple instances, move quotas to a shared gateway or transactional shared store.
- Current deployment config maps one API key to one configured tenant. This is a single-tenant deployment mode with tenant-partitioned storage primitives, not a finished multi-tenant SaaS identity system.

## Optional multi-host Redis REST quotas

For a deployment spanning multiple Core hosts, an optional Redis REST adapter is available in `core/redis-rest-quota.js`. It executes a short Lua script with Redis `EVAL`, so the read/check/increment decision is atomic on the Redis server. It uses the Redis server clock, not each Core host's local clock, and hashes tenant/quota keys before sending them.

Configure both secrets together:
```bash
SAMURAI_QUOTA_REDIS_REST_URL=https://YOUR_DATABASE.upstash.io
SAMURAI_QUOTA_REDIS_REST_TOKEN=YOUR_STANDARD_REST_TOKEN
WEB_INTELLIGENCE_QUOTA_REDIS_TIMEOUT_MS=2500
```

If either Redis setting is supplied without the other, Core startup fails rather than silently falling back. If neither is supplied, Core uses the local shared-file backend described below. Redis REST calls are disabled until the owner explicitly configures credentials. No Redis account was created, no credential was added, and no paid request was made during implementation.

The adapter requires an HTTPS origin with no URL credentials, query, fragment, path, or IP-literal host; redirects are rejected; responses are bounded and errors are redacted. The Redis token is a privileged secret: keep it server-side and grant only the commands needed by the EVAL script where the provider's ACL model permits it. Redis service pricing, availability, retention, region, and contractual terms must be reviewed before enabling. This is optional infrastructure, not a free or pre-provisioned service.

## Cross-process quota backend

Core now uses a shared, file-backed quota ledger for Web Intelligence tenant and provider limits. The default file is `core/data/web-intelligence/shared-quotas.json`; override it with `SAMURAI_WEB_INTELLIGENCE_QUOTA_FILE`. Multiple Core processes on the same host can share the same absolute path and serialize counter updates through an exclusive lock plus atomic state replacement.

- Tenant-wide and provider-operation counters use separate hashed namespaces; raw tenant IDs are not written into the quota ledger.
- Each increment is serialized under one cross-process lock, so concurrent processes cannot each admit the full tenant allowance.
- The ledger is owner-only (0600), its directory is private (0700), and writes use an exclusive temporary file, fsync, and atomic rename.
- Corrupt or unsafe state, lock contention, and storage failures fail closed with HTTP 503. A full bucket table also fails closed rather than evicting active quota records.
- Configure `WEB_INTELLIGENCE_QUOTA_LOCK_TIMEOUT_MS` (default 3000 ms) and `WEB_INTELLIGENCE_QUOTA_MAX_BUCKETS` (default 50000; bounded 100–500000).
- The pre-authentication IP limiter remains process-local; it is an abuse-control layer, not a global distributed quota.
- A process crash can leave a stale lock. Automatic lock deletion is deliberately NOT IMPLEMENTED; an operator must verify the writer is dead and remove the stale lock through a controlled maintenance procedure.

**Deployment boundary:** this backend coordinates processes sharing one trusted local filesystem on one host. It is NOT a multi-host distributed quota service. Do not point it at NFS or an unverified network filesystem; lock and rename semantics may differ. For multiple hosts, use a transactional shared service (e.g. PostgreSQL/Redis with atomic server-side operations) before claiming cluster-wide quotas. This file backend is a low-dependency single-host scale-up path, not a substitute for a distributed datastore.

## Tenant quotas and lock diagnostics

The Core API applies a tenant-wide request quota (default 20 requests/minute) shared across all client keys for the same tenant, plus a separate provider-operation quota (default 5 search/extract requests/minute per tenant). Configure with `WEB_INTELLIGENCE_RATE_LIMIT_WINDOW_MS`, `WEB_INTELLIGENCE_RATE_LIMIT_MAX`, `WEB_INTELLIGENCE_PROVIDER_RATE_LIMIT_WINDOW_MS`, and `WEB_INTELLIGENCE_PROVIDER_RATE_LIMIT_MAX`. Limits are bounded at startup. These in-memory counters are process-local; a multi-instance deployment must use a shared gateway or transactional quota backend before claiming a global tenant limit.

The `GET /integrity` response now includes `writerLock` diagnostics. States are `unlocked`, `active`, `stale-candidate`, `unknown-owner`, `invalid`, or `unsafe`. A stale candidate means the recorded PID is not running on the same host; it is not proof that the lock can safely be deleted. The diagnostic intentionally never removes lock files and never returns the lock token. Operators must verify that no writer is active before manual recovery. Automatic stale-lock reclamation remains disabled because PID reuse, host changes, and shared-filesystem semantics make automatic deletion unsafe.

## Evolution path for 2027–2029

Do not solve future scale by adding more synchronous JSON-file features. Keep the router and evidence-pipeline contracts stable while replacing the persistence adapter when the workload requires it:

1. **Single-host pilot:** current JSON store, strict size/retention caps, backups, and operator-controlled stale-lock recovery.
2. **Multi-customer production:** per-customer identities/roles and authorization-derived tenant IDs; PostgreSQL transactions with unique `(tenant_id, evidence_hash)` and `(tenant_id, evidence_id)` constraints; shared rate limits and migrations.
3. **High-volume collection:** background job queue/outbox, worker leases, idempotency keys, bounded concurrency, object storage for large artifacts, and signed/externally anchored audit checkpoints.
4. **Security operations:** key rotation, encrypted backups/at-rest encryption, retention/deletion policy, restore drills, dependency/SBOM scanning, threat-model review, and independent penetration testing.

These are explicit future gates, not capabilities claimed by this implementation. Current code does not include PostgreSQL, distributed workers, OIDC/RBAC, encrypted storage, signed audit anchoring, or production penetration-test evidence.