# HAMYLION Security Audit v1

Date: 2026-12-05

## Scope

Review of FastAPI routes, API-key authentication, WebSocket ticket flow, request schemas, PostgreSQL/Redis configuration, Docker Compose exposure, and CI. Remediation is isolated on `security/hamylion-hardening-v1`.

## Findings

| Finding | Severity | Status | Evidence / impact |
|---|---|---|---|
| Runtime API/Worker DB role previously inherited privileged Postgres identity | CRITICAL | FIXED / VERIFIED IN PRIOR CI | Separate migration/runtime credentials, role demotion and DML-only grants |
| Redis previously accepted unauthenticated connections | HIGH | FIXED / VERIFIED IN PRIOR CI | Redis password required; no host port published |
| Unbounded HTTP request body | HIGH | FIXED / VERIFIED — CI PASS | 1 MiB default ASGI cap; handles Content-Length and chunked requests |
| No application-level write throttling | MEDIUM | CODE EXISTS — CI PENDING | Redis Lua fixed-window limits for event writes, replay and ticket minting; fail-closed |
| WebSocket browser Origin not checked | MEDIUM | CODE EXISTS — CI PENDING | Exact allowlist; browser Origin rejected if not configured |
| WebSocket ticket is a query parameter | HIGH | BLOCKED | Ticket may leak into proxy/ingress/tracing logs. Uvicorn access log is disabled; no proxy config exists here |
| No TLS/reverse-proxy configuration | HIGH for remote exposure | NOT IMPLEMENTED | Compose binds API to loopback; remote TLS remains deployment work |
| Used/expired ticket rows are not purged | LOW | NOT IMPLEMENTED | Potential unbounded table growth |
| API key hashes use SHA-256 | LOW / CONDITIONAL | ACCEPTED WITH REQUIREMENT | Safe only for high-entropy random API keys; do not use human-selected secrets |
| Backup/restore, load/soak, multi-node failover, isolated staging | RELEASE BLOCKERS | NOT VERIFIED | No production/staging execution performed |

## Implemented hardening in this branch

- HTTP request bodies capped at 1 MiB by default (configurable); oversized requests return 413.
- Redis Lua script atomically increments and expires fixed-window rate counters.
- Defaults: 120 event writes per project per 60 seconds and 30 WebSocket tickets per project per 60 seconds.
- Event creation, manual replay and ticket minting are throttled.
- Rate limiting fails closed with HTTP 503 if Redis is unavailable.
- Browser WebSocket Origin must exactly match `HAMYLION_WS_ALLOWED_ORIGINS`; empty allowlist rejects browser-origin connections.
- Compose passes all settings; `.env.example` documents the configuration.

## Configuration and operational caveats

Set `HAMYLION_WS_ALLOWED_ORIGINS` to exact comma-separated trusted origins, for example `https://console.example.com,https://admin.example.com`. Do not use wildcards. Browser clients will be denied if the list is empty; non-browser clients without an Origin header remain supported.

The 1 MiB body cap and rate defaults are initial guardrails, not measured capacity claims. Tune only after measuring actual payloads and expected traffic.

The WebSocket ticket remains in the query string. Before remote exposure, verify that the actual reverse proxy and all observability layers redact the `ticket` parameter. Prefer a transport that does not place credentials in the URL if client compatibility allows.

## Verified CI evidence\n\n- [GitHub Actions run 47539902168](https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/47539902168)\n- Tested commit: `da9ee734363fc7656403f749baa8a360701b5783`\n- PostgreSQL 16 + Redis 7 integration suite: **13 passed, 0 failed**\n- Python compile, Compose YAML validation, and `git diff --check`: PASS\n- Full Docker Compose build/startup: PASS\n- Migration container exit code: 0; API `/health`: PASS\n- Runtime DB role privilege assertions and Compose cleanup: PASS\n\n## Verification still required

- Run this branch's static validation, PostgreSQL/Redis integration suite and full Compose startup.
- Add cleanup/retention for expired and consumed tickets.
- Verify proxy/ingress log redaction and TLS policy.
- Add API-key rotation/revocation and audit trail before external tenant onboarding.
- Run dependency and secret scans.
- Test rate limiting under concurrent API instances and Redis failover.
- Perform backup/restore, load/soak, multi-node failure and isolated staging tests.

## Release decision

**NOT PRODUCTION READY.** This is targeted hardening, not a complete penetration test or production security sign-off. No merge, production deployment, paid service, or modification of the original working branch was performed.
