# SAMURAI X10 ↔ Autonomous Engine integration contract

Status: **PARTIAL CLIENT IMPLEMENTED — TASK READ / DRAFT CREATE ONLY**

This launcher is the Android control surface. The separate repository
`smokblack999-a11y/SAMURAI-Autonomous-Engine` remains the execution service.
Do not copy its planner, policy gate, browser worker, or decision ledger into
the Android application.

## Verified engine API (repository main, version 0.4.1)

Base URL is deployment-specific. The current engine defaults to
`127.0.0.1:8088`; this loopback address is not reachable from a different
device. A reachable deployment must use a trusted TLS endpoint and a
configured `SAMURAI_API_TOKEN`.

- `GET /api/health` — unauthenticated health projection.
- `GET /api/directions` — supported task directions.
- `GET /api/tasks` — authenticated task list.
- `POST /api/tasks` — create a task.
- `GET /api/tasks/{id}` — task and current state.
- `GET /api/tasks/{id}/events` — event list (JSON response; not an SSE stream).
- `POST /api/tasks/{id}/plan` — ask the engine to compile a plan.
- `POST /api/tasks/{id}/plan/manual` — submit a user-authored plan; the engine validates it locally without calling an LLM.
- `POST /api/tasks/{id}/run` — start a task only after its plan is in `planned` state.
- `GET /api/tasks/{id}/approval` — read the currently pending approval while the task is `awaiting_approval`; response includes the one-time `approval_id`, summary and expiry.
- `POST /api/tasks/{id}/approve?approval_id=<id>&approved=true|false` — submit the one-time approval decision. The `approval_id` is mandatory; only a `human` principal can decide.
- `POST /api/tasks/{id}/stop` — request stop; read the task back to confirm its resulting state.
- `GET /api/tasks/{id}/audit` — retrieve the task's tenant audit events and chain-validity result.

All `/api/*` routes except `/api/health` require `Authorization: Bearer <token>`
when a token is configured or the service is bound beyond loopback. The engine
fails closed for remote bind without a token.

## Android launcher implementation status

Implemented in the launcher branch:
- HTTPS-only base endpoint validation (no credentials, query, fragment or API path).
- Client-side task start URL check requires HTTPS, a hostname, no URL credentials and no fragment; engine-side URL, DNS/IP and exact-domain policy remains authoritative.
- TLS health check plus authenticated directions request to verify both reachability and Bearer token.
- AES-256-GCM credential encryption using an Android Keystore-backed key; ciphertext and IV only are stored in app preferences.
- Explicit Connect / Disconnect screen; credentials are saved only after both checks succeed.
- Redirect following is disabled; request and read timeouts are bounded.

The task console supports authenticated task listing and draft-only task creation through POST /api/tasks. New tasks use run_mode=dry_run, screenshots off and page-context transfer off; the launcher does not call the planner. A read-only task detail screen reads GET /api/tasks/{id}, GET /api/tasks/{id}/events and GET /api/tasks/{id}/audit, displaying the task projection, plan summary/steps, event metadata and audit-chain status. Task IDs are restricted to a conservative path-safe character set before URL construction. Raw event messages are intentionally not rendered in the mobile UI. Not implemented: plan generation/editing, approval, execution, stop control, live event polling, result receipts, and reconnect/backoff UI.

## Task creation payload

The Android adapter must send only the engine's strict `TaskCreate` schema:

- `name`, `goal`, `start_url` are required.
- `direction`: `website_automation | registration | data_collection | crm_operations | form_processing | custom_workflow`.
- `decision_rules`, `must_not`, `reference_urls[]`, `allowed_domains[]`.
- `outcome_a` and `outcome_b`: each has `kind` (`url_contains` or `text_contains`), `value`, optional `description`.
- `run_mode`: `safe_autonomous | confirm_critical | dry_run`.
- `preauthorize_account_creation`, `max_actions` (1–40), `store_screenshots`,
  `allow_page_context_to_llm`.

The engine uses strict validation and rejects unknown fields. Never send passwords,
API keys, or tokens in task text. The engine's secret references are worker-side.

## Lifecycle and UI truth rules

Known states: `draft`, `planning`, `planned`, `queued`, `running`,
`awaiting_approval`, `previewed`, `succeeded`, `failed`, `stopped`,
`interrupted`.

The launcher must render the state returned by the engine, not invent progress. During `awaiting_approval`, it must poll/read the approval resource, display the exact action summary and expiry, and submit the returned `approval_id`; it must never fabricate or reuse an approval ID.
A task is successful only when the engine returns `succeeded` and its result
projection is read back. `previewed` / `DRY_RUN_ONLY` is not execution success.
Approval must be a direct user action. Network loss must show disconnected or
unknown; it must not silently retry paid or critical actions.

## Security and integration gates

1. Store the API token only with Android Keystore-backed encryption; never in
   plain SharedPreferences, logs, task text, or exported theme backups.
2. Require HTTPS for non-loopback endpoints. Do not add permissive cleartext traffic.
3. Provide explicit Connect / Disconnect and a visible endpoint identity.
4. Health is a reachability signal, not proof that the planner or browser runtime works.
5. Do not enable Run until task creation, plan read-back, policy state, and approval
   requirements are visible.
6. Do not claim browser execution is verified: engine STATUS_RU.md currently lists
   Chromium E2E as unverified.
7. Keep local launcher features working when the engine is offline.

## One-touch future integration

The intended user flow is a single **CONNECT ENGINE** setup in the launcher:
endpoint + secure token entry, health validation, then the task console becomes
available. It must not require copying engine code into the APK. This is a
future integration milestone; this document alone does not implement the client.
