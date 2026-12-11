# SAMURAI Auto-Service Revenue Intelligence V1

## Scope

A read-only audit for auto-service, detailing, diagnostics, tire, maintenance and repair businesses. V1 measures lead response-time gaps and conversion outcomes by acquisition source and service category.

It is not a full workshop ERP, booking system, accounting system, or proof of recovered revenue.

## Data contract

CSV headers:

```csv
lead_id,created_at,first_response_at,outcome,source,service_type
L-001,2026-12-01T09:00:00Z,2026-12-01T09:03:00Z,won,whatsapp,detailing
L-002,2026-12-01T09:10:00Z,,lost,instagram,diagnostics
```

- `lead_id`: unique pseudonymous identifier only.
- `created_at` and `first_response_at`: RFC3339 timestamps with explicit timezone.
- `outcome`: `open`, `won`, or `lost`. Define `won` as a completed/paid job; use that definition consistently.
- `source`: `whatsapp`, `telegram`, `instagram`, `phone`, `website`, `walk_in`, or `other`.
- `service_type`: `detailing`, `diagnostics`, `maintenance`, `repair`, `tires`, `bodywork`, `wash`, or `other`.
- Do not include names, phone numbers, emails, license plates, VINs, message text, or other direct identifiers.

Only the four required columns plus the optional `source` and `service_type` columns are accepted. Any other column is rejected before analysis; do not include personal data. Missing optional dimensions default to `other`. Lead IDs must contain only letters, numbers, `_` or `-`.

## Output

- Overall response-time and outcome summary.
- Within-SLA, late-response and no-recorded-response cohorts.
- Breakdown by lead source and service category.
- Optional economic scenario from explicit operator-supplied assumptions. It is illustrative, not a forecast.

Missing timestamps are not proof that no contact occurred. Response-time association does not prove causation.

## Hybrid operation

- Local mode: run the CLI against a redacted CSV; the file stays on the operator's device.
- Remote mode: send the redacted CSV to the authenticated Core endpoint. The audit module is stateless and does not persist the uploaded lead rows.
- No AI API, outbound messages, or paid service is required.

SQLite persistence is deliberately not included in this first read-only audit. The current Core supports Node.js >=20; a SQLite implementation must first pass an explicit runtime-compatibility decision and retention/security tests. Do not store raw customer exports by default.

## API

`POST /api/auto-service/revenue-audit`

Requires `X-API-Key` and the existing Core lead rate limiter. Send either `csv` or a `leads` array with `currency` and optional `slaMinutes`.

## Commercial gate

Do not sell a revenue-lift promise. First obtain a redacted sample export, agree on field definitions and SLA, deliver a reproducible audit, and ask the business to pay for a bounded pilot only if the audit identifies a meaningful and actionable response gap.
