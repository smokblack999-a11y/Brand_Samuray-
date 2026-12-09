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
