# SAMURAI Mail Intelligence V1

Status: isolated V1 module with opt-in Core HTTP integration.

## Scope

- Normalize bare DNS hostnames and reject email addresses, URLs, IP addresses, wildcards, and malformed labels.
- Keep a provider seed registry from the user-supplied list. All imported records start with `provenance_status=unknown`; registry membership is not proof of current provider ownership or mailbox availability.
- Inspect public DNS MX, TXT/SPF, _dmarc TXT, NS, and A records.
- Summarize SPF/DMARC/DKIM signals without presenting them as a certification or numeric security score.
- Report IMAP/SMTP/POP3 compatibility as unknown until current provider documentation is collected; no active protocol probing is performed.
- Check DKIM only when explicit selectors are supplied. A missing selector is not a failed DKIM result.
- Persist domains and scan history in a local SQLite database.
- Expose an Express router mounted behind the Core's existing API-key middleware.

## Runtime

Requires Node.js >=22.5 with `node:sqlite` and the existing Core Express dependency. No new npm package, paid API, SMTP login, IMAP login, mailbox enumeration, credential collection, or external scanning service is used.

Node 22 may print an experimental warning for `node:sqlite`. Node 20 remains supported by the existing Core when this feature is disabled, but cannot run this module.

## Enable

Set these environment variables for the Core process:

```sh
MAIL_INTELLIGENCE_ENABLED=true
MAIL_INTELLIGENCE_SEED_PROVIDERS=true
# Optional; default: core/mail-intelligence/data/mail-intelligence.sqlite
MAIL_INTELLIGENCE_DB=/absolute/path/to/mail-intelligence.sqlite
```

The feature is disabled by default. Provider seeds are imported only when the second flag is true. Every seed retains `provenance_status=unknown`.

## API

When enabled, mounted at `/api/mail-intelligence` and protected by the existing `X-API-Key` middleware:

- `GET /domains?limit=100` — list known domains.
- `POST /domains` — register a domain. JSON body: `{"domain":"example.com","source":"manual","provenanceStatus":"unknown"}`.
- `GET /domains/:domain` — retrieve a domain, latest scan, security signal summary, and compatibility status.
- `POST /domains/:domain/scan` — run public DNS inspection and return security signal/compatibility summaries. Optional body: `{"dkimSelectors":["selector1"]}`.

## Data interpretation

- MX records indicate advertised mail routing, not that a mailbox exists.
- SPF and DMARC are read from DNS TXT records.
- DKIM is selector-specific; exhaustive selector guessing is intentionally not implemented.
- SMTP/IMAP reachability, STARTTLS, AUTH, account creation, password recovery, and mailbox contents are not tested.
- DNS temporary failures are represented separately from missing records.
- Provider labels and country hints are unverified metadata, not authoritative assertions.

## Source provenance

The original list's source is unknown. Seed records preserve this uncertainty. Do not sell or redistribute the raw source list as verified data. Confirm provenance and provider-domain relationships before external commercial use.

## Storage

The SQLite database and its WAL files are runtime data, ignored by Git. The module creates the database with restrictive permissions where supported. Back up the database before manually changing or replacing it.

## Tests

Run from the repository root:

```sh
node --test core/mail-intelligence/test/*.test.js
```


## Provider Reality Check snapshot

A separate evidence snapshot is available in `provider-reality-evidence.json` and exposed by the API:

- `GET /providers/reality` — full provider registration/protocol evidence snapshot.
- `GET /providers/reality/:domain` — evidence for one exact domain.

The snapshot was manually reviewed on 2026-12-09 and contains 18 domain candidates. It separates mailbox-registration availability from published IMAP/SMTP/POP settings. Provider policy may depend on country, existing customer status, account type, migration eligibility, or the exact legacy address. A documented server setting is not a live connectivity test.

The snapshot includes official provider sources where available. Where the provider's public documentation does not establish new-account eligibility, the status is `unknown`; where a hostname is not unambiguously mapped to a legacy suffix, it is left null rather than inferred. Some legacy or secondary evidence is explicitly marked as such.

Important findings from the reviewed sources:

- Comcast/Xfinity no longer creates new `@comcast.net` accounts.
- BT withdrew first-time BT Email creation in October 2022; extras are limited to eligible existing account holders.
- Telia says new Webmail accounts cannot be created since 1 October 2025.
- Bell stopped offering new Bell/Sympatico email addresses in 2023; existing accounts have service-retention conditions.
- Tele2's legacy email service has ended.
- Skynet and Neuf are treated as legacy address spaces; provider docs support existing addresses, not new allocations on those exact suffixes.
- Bluewin and Juno publish new-account signup paths; Posteo is paid and the `.de` primary-signup status is not confirmed.

Unresolved provider-only labels from the original list (KPN, Virgin Media, Arcor) remain unresolved because no exact domain was supplied. No domain has been guessed for them.

The evidence is a dated manual snapshot, not a continuously maintained feed. Re-check provider pages before operational, legal, or commercial decisions.

## Provider Eligibility Engine V1

The deterministic eligibility evaluator is exposed alongside the raw evidence snapshot:

- `GET /providers/eligibility?maxAgeDays=30` — evaluate all 18 provider records.
- `GET /providers/eligibility/:domain?maxAgeDays=30` — evaluate one exact domain.
- `maxAgeDays` accepts an integer from 1 to 365; default is 30.
- The evaluator maps the evidence status into a conservative decision, reports snapshot freshness, source URL count, protocol-settings completeness, and normalized cost availability.
- A signup decision of `SIGNUP_PATH_DOCUMENTED_NOT_GUARANTEED` means only that a public signup path is documented; it does not guarantee local-part availability or eligibility from a user's country.
- The current evidence snapshot has a single top-level review date (`2026-12-09`). Per-source publication dates and normalized price records are not captured, so the engine marks costs as `NOT_STRUCTURED_IN_EVIDENCE` and does not pretend that each source was freshly checked independently.
- Stale, future-dated, unknown-date, unknown-status, or source-less records require review. This V1 calculates freshness on request; it does not schedule background web checks or contact providers.

This engine is a rule-based evidence interpreter, not a mailbox checker, registration bot, protocol tester, or legal eligibility determination.
