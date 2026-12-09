# SAMURAI Mail Intelligence V1.1 — Provider Reality Report

Audit date: 2026-12-09  
Scope: 18 supplied domain candidates  
Source-list provenance: unknown  
Evidence registry: [provider-reality-evidence.json](./provider-reality-evidence.json)

## Executive result

The earlier DNS snapshot found MX, SPF and DMARC records for all 18 candidates. This report answers a different question: whether a person can create a new mailbox on the exact supplied suffix, and whether the provider publishes client protocol settings.

A live DNS record is not evidence that new registration is open. A published IMAP/SMTP setting is not proof that the service is reachable or that any particular mailbox exists.

## New-mailbox availability

| Status | Count | Meaning |
|---|---:|---|
| `open_signup_documented` | 2 | Current new-account path documented for the exact suffix |
| `provider_customer_required` | 4 | Requires a qualifying telecom/provider customer account |
| `existing_account_required` | 1 | Additional addresses only for eligible existing email account holders |
| `closed_to_new_users` | 3 | New address creation stopped |
| `legacy_existing_only` | 3 | Existing legacy addresses documented; new allocation on that suffix not established |
| `discontinued` | 1 | Service ended |
| `migration_deadline_passed` | 1 | Transfer/reactivation window has passed; individual mailbox state unknown |
| `unknown` | 2 | Current official public evidence did not establish signup eligibility |
| `paid_signup_other_suffix` | 1 | Paid provider, but new signup for this exact suffix not confirmed |

## Domain-level conclusion

### Public signup path documented
- `juno.com` — Juno documents free account signup; current signup page requires mobile verification (or phone signup support).
- `bluewin.ch` — Swisscom documents free Bluewin E-Mail light signup, including registration without an existing Swisscom Login.

### Provider-customer gated
- `sfr.fr` — SFR Mobile/Box account required; number of addresses/aliases depends on subscription type.
- `orange.fr` — Orange Internet/Open contract required for secondary mailboxes.
- `free.fr` — Freebox subscriber flow.
- `ziggo.nl` — Ziggo customer flow; limits depend on customer product.

### Existing account / legacy / closed
- `comcast.net` — Xfinity stopped creating new accounts in June 2024.
- `btinternet.com` — BT stopped first-time account creation in October 2022; extra addresses remain possible for eligible existing account holders.
- `telia.com` — Telia stopped new Webmail account creation on 1 October 2025; existing service is subject to Telia customer/product and fee conditions.
- `sympatico.ca` — Bell stopped offering new email addresses; existing account retention conditions apply.
- `roadrunner.com` — Spectrum legacy mailbox space; new customer availability is not documented. Exact server hostname for this suffix was intentionally left unresolved.
- `skynet.be` — Existing addresses continue to work; new free Proximus addresses use `@proximus.be`, not a newly allocated `@skynet.be`.
- `neuf.fr` — Existing addresses are supported through SFR mail settings; current new-account flow is for `@sfr.fr`.
- `tele2.nl` — Legacy Tele2 email service ended.
- `iprimus.com.au` — Migration/reactivation deadlines advertised by the successor provider have passed. Do not infer that an individual legacy mailbox remains active.

### Unresolved / insufficient evidence
- `earthlink.net` — Current client settings are published, but new-account availability remains unverified.
- `videotron.ca` — Current client settings are published, but new-account availability remains unverified.
- `posteo.de` — Paid signup is documented, but the exact `@posteo.de` suffix is not confirmed as a current primary signup choice. Do not treat it as verified open registration.

## Commercial interpretation

The list is not an inventory of 18 providers where a buyer can freely create addresses. The strongest public signup candidates are Juno and Bluewin; both still require passing their own signup/verification process. Four additional domains are useful only to customers of the respective telecom providers. At least eight candidates are legacy/closed/discontinued or subject to expired migration paths. Three provider names from the supplied source (KPN, Virgin Media, Arcor) have no exact domain and remain unresolved.

For a commercial lead-data product, this dataset should be sold only as a dated provider-domain evidence catalog, not as a list of available mailboxes, account-registration shortcuts, deliverable inboxes, or verified identities. The unknown original source provenance also prevents asserting collection rights, freshness, or consent.

## Evidence and confidence rules

- Per-domain source URLs and detailed status rationale are in `provider-reality-evidence.json`.
- Official provider documentation is preferred. Provider-community evidence and independent guides are explicitly marked where used.
- `unknown` is a valid result; it must not be converted to `available`.
- Protocol configuration is documentation only. No SMTP/IMAP/POP3 connection, TLS handshake, login, mailbox enumeration, address registration, or deliverability test was performed.
- No mailbox existence, ownership, account control, or domain registration eligibility is asserted.

## API

When Core is enabled, routes are mounted behind existing API-key middleware:

- `GET /api/mail-intelligence/providers/reality`
- `GET /api/mail-intelligence/providers/reality/:domain`

Enable with `MAIL_INTELLIGENCE_ENABLED=true`. The feature remains disabled by default.
