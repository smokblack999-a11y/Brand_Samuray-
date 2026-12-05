# SAMURAI Web Intelligence — local MVP

Status: Core-connected, opt-in manual evidence inbox. Browser capture and autonomous crawling are not included.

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
- Single-record and batch writes use a temporary file and atomic rename; the file is created with owner-only permissions where supported.
- `addMany()` validates the complete batch first and commits it with one atomic replacement, preventing partial batches on validation or write failure. Batch size is capped at 100.
- Corrupt or unknown-version stores fail closed and are not overwritten.
- Local storage permissions are not encryption. Device-level encryption and backups remain the operator's responsibility.
- Supplier data is unverified by default. Price comparisons are meaningful only within the same currency and comparable product/quantity/terms.

## Core Evidence API and transactional storage

The Core API can expose this inbox when explicitly enabled. It accepts manual, owner-supplied evidence only; it does not fetch a URL or trust caller-supplied provenance.

Runtime requirements:
- Node.js 22.5 or newer for the built-in `node:sqlite` module.
- Set `WEB_INTELLIGENCE_ENABLED=true`; the feature is off by default.
- Set `WEB_INTELLIGENCE_DB_PATH` to a persistent local file. The default is `core/data/web-intelligence/evidence.sqlite`.
- Keep the database on persistent storage and include it in a backup policy. It is excluded from the Docker build context.

Authenticated endpoints (all require the existing Core `X-API-Key`):
- `GET /api/web-intelligence/health`
- `POST /api/web-intelligence/evidence`
- `POST /api/web-intelligence/evidence/batch` with JSON `{"items":[...]}` (maximum 100 entries)
- `GET /api/web-intelligence/evidence?limit=100`
- `GET /api/web-intelligence/evidence/:id`
- `GET /api/web-intelligence/offers/compare`
- `GET /api/web-intelligence/audit?limit=100`
- `GET /api/web-intelligence/audit/verify`

An evidence input contains only `title`, `sourceUrl`, `selectedText`, optional `capturedAt`, and optional `offer`. Caller-supplied `provider`, `sourceTrust`, status, IDs, and hashes are rejected. The API marks these records as `manual_import` and `unverified`; it does not let an API caller promote its own evidence to verified.

The SQLite store uses WAL, a busy timeout, foreign-key enforcement, `synchronous=FULL`, and `BEGIN IMMEDIATE` writes. Each batch validates before writing, deduplicates by evidence hash, checks the capacity bound, and stores evidence plus audit events in one transaction. The database stores a separate SHA-256 digest for the complete serialized evidence payload; that digest is included in the audit event hash chain and rechecked against the stored payload on startup and through `/audit/verify`. SQLite triggers make evidence and audit rows append-only through the application connection. A schema-v1 migration first verifies the legacy audit chain and row relationships before adding payload digests; a broken legacy chain is rejected without advancing the schema version. Capacity overflow is rejected; old evidence is never silently deleted.

The hash chain is tamper-evident, not an external WORM ledger: an administrator able to modify the database file and schema can remove triggers or rewrite the database and recompute hashes. The verifier detects changed payloads, changed audit events, missing rows, duplicate audit references, and sequence gaps when the expected chain remains intact. For stronger evidentiary guarantees, add independently held signatures or external immutable storage. SQLite's local transactions serialize concurrent writers on a shared database file; they do not provide tenant isolation across the existing single shared Core API key.

The legacy JSON store remains useful for isolated single-writer local workflows. It is not the Core multi-process backend and still has no cross-process locking.

## Not included yet

- ScriptCat userscript (browser not selected/verified).
- AI extraction or autonomous browsing.
- SAMURAI Core routes or CRM writes.
- Cryptographic signatures or immutable external ledger.
- Automatic supplier outreach or form submission.


## Provider registry and evidence pipeline

The isolated provider layer lives in `provider-registry.js` and `evidence-pipeline.js`.

- Providers must declare supported capabilities and implement the matching methods.
- Providers register disabled by default; enabling one is an explicit operator action.
- Calls receive an AbortSignal and have a bounded timeout.
- Search/extract results are validated as a complete batch before persistence.
- The pipeline requires the store's `addMany()` contract and commits each provider result batch in one atomic file replacement.
- Caller cancellation is propagated to the provider; cancellation/timeout prevents the pipeline from proceeding to persistence.
- Captured records retain provider ID and operation provenance; provider-derived records remain `unverified`.
- No provider is bundled or activated by default. SpecStream credentials, network calls, and billing are not configured.

Run the focused tests with:

```bash
node --test web-intelligence/*.test.js
```

The registry is an integration boundary, not a browser or network crawler. Provider implementations must separately enforce SSRF protections, redirect validation, response-size limits, and secret redaction before production use. The local JSON store's atomic rename protects against partial file replacement, but does not provide multi-process locking or distributed transaction isolation; concurrent writers can still race. Use a single writer or a transactional database before multi-process deployment.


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
