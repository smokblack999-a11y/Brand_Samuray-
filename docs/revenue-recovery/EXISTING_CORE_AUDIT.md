# SAMURAI Revenue Recovery — Existing Core Audit

Status: READ-ONLY INSPECTION / findings are not fixes.
Inspected source: repository default branch at 6da96e2375542103019911ada7d290160f4b07b4.

## VERIFIED existing code

- `core/server.js` exposes Telegram Business webhook `POST /api/telegram/webhook`.
- Webhook secret is checked by `requireWebhookSecret`.
- Event key is derived from business connection ID, chat ID and message ID.
- `claimEvent` is called for deduplication and records a processing lead.
- Lead scoring exists in `core/lead-engine.js`; it is keyword/heuristic scoring from 0–100, not a trained predictive model.
- `core/store.js` persists leads in a JSON file (`leads.json`) using synchronous file writes and temp-file rename.
- `/api/leads` and `/api/stats` are protected by `X-API-Key`.
- OpenAI reply generation is optional when `OPENAI_API_KEY` is absent.
- `AUTO_REPLY=false` is the documented safe default.
- Core tests cover health, readiness, API key enforcement, lead scoring/persistence, message bounds, webhook secret and duplicate event delivery.
- README explicitly says persistent storage, lead pipeline, dashboard, onboarding and billing are future gates; do not represent them as complete.

## CRITICAL — webhook acknowledgement ordering

In the current webhook handler, `res.sendStatus(200)` occurs before event validation, `claimEvent`, durable storage, scoring and processing.

Consequence: if the process stops or storage fails after the 200 response, Telegram has already been acknowledged and the message may be lost without retry. The outer catch only logs the error after acknowledgement.

Required correction before any commercial pilot:
1. Validate the update.
2. Durably enqueue/claim the event.
3. Only then return 2xx.
4. Process asynchronously from a durable queue with retry/backoff and dead-letter state.
5. Expose queue lag and failed-event counts.
6. Test crash/restart and duplicate delivery.

Do not solve this by doing all LLM work synchronously before acknowledgement; the durable ingest boundary should be short and deterministic.

## HIGH — JSON file store is single-instance MVP storage

The store reads and rewrites the full JSON array. This is simple and inspectable but has no database transaction, unique constraint, multi-process coordination, or tenant isolation.

Risks:
- concurrent writers or multiple server instances can overwrite each other's updates;
- full-file reads/writes grow with dataset size;
- no demonstrated backup/restore or retention workflow;
- no tenant boundary is visible in the current lead model.

Use a transactional database before multi-tenant or horizontally scaled production. SQLite may suit a single-instance pilot; Postgres is the later multi-tenant path. Do not migrate until tests and backup/restore are designed.

## HIGH — current scoring is a heuristic

The current keyword lists add/subtract fixed points. It does not model industry, intent context, response history, lead outcomes or calibrated conversion probability.

Use the current score only as a sorting hint. Do not market it as predictive AI. Add explainable features and evaluate against owner-labelled outcomes before changing thresholds.

## HIGH — no demonstrated revenue attribution model

Current stats expose counts by status and intent plus average score. No inspected code establishes:
- appointment / visit / won / lost states;
- owner-confirmed collected revenue;
- recovery attribution;
- event timeline;
- incremental lift versus baseline.

This is the most important product gap. Build an auditable outcome ledger, not another generic AI dashboard.

## MEDIUM — generated replies and outbound controls

Reply generation is optional and the documented auto-reply default is false. Keep human approval default. Add an explicit approval record and outbound idempotency key before sending any recovery follow-up.

## MEDIUM — product surface / onboarding

The README says dashboard, onboarding and billing remain later work. The existing API is a useful base, but no evidence in this audit establishes a complete customer-facing commercial workflow.

## Recommended implementation sequence

P0. Fix durable webhook acknowledgement and retry semantics.
P1. Add lead lifecycle + append-only event timeline + owner-confirmed outcome/revenue records.
P2. Add SLA/follow-up queue and approval-gated message drafts.
P3. Add a narrow owner dashboard and export.
P4. Pilot with one Almaty auto-service/detailing business; measure baseline and 30-day results.
P5. Only after paid validation: multi-tenant hardening, billing, other channels, and AccName-driven browser integration.

## Verification still required

- Run the current Core test suite on the exact candidate branch.
- Add crash/restart, concurrent-write, retry and event-order tests.
- Inspect dependency audit details before changing dependencies.
- Review authentication, tenant isolation, retention, backup/restore and production deployment.
