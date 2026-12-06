# HAMYLION Security and Recovery Audit v1

Date: 2026-12-05

## Scope

Review of FastAPI routes, API-key authentication, WebSocket ticket flow, request schemas, PostgreSQL/Redis configuration, Docker Compose exposure, reliability CI, and the PostgreSQL disaster-recovery rehearsal. Security hardening is inherited from \`security/hamylion-hardening-v1\`; this branch adds the PostgreSQL-only DR v1 work.

## Findings and status

| Finding | Severity | Status | Evidence / impact |
|---|---|---|---|
| Runtime API/Worker DB role previously inherited privileged Postgres identity | CRITICAL | FIXED / VERIFIED IN CI | Separate migration/runtime credentials, role demotion and DML-only grants; prior CI run 47539902168 |
| Redis previously accepted unauthenticated connections | HIGH | FIXED / VERIFIED IN CI | Redis password required; no host port published; prior CI run 47539902168 |
| Unbounded HTTP request body | HIGH | FIXED / VERIFIED IN CI | 1 MiB default ASGI cap; oversized request returns 413; prior CI run 47539902168 |
| No application-level write throttling | MEDIUM | FIXED / VERIFIED IN CI | Redis Lua fixed-window limits for event writes, replay and ticket minting; fail-closed; prior CI run 47539902168 |
| WebSocket browser Origin not checked | MEDIUM | FIXED / VERIFIED IN CI | Exact allowlist; browser Origin rejected if not configured; prior CI run 47539902168 |
| WebSocket ticket is a query parameter | HIGH | BLOCKED FOR REMOTE EXPOSURE | Ticket may leak into proxy/ingress/tracing logs. Uvicorn access log is disabled; no proxy config exists here |
| No TLS/reverse-proxy configuration | HIGH for remote exposure | NOT IMPLEMENTED | Compose binds API to loopback; remote TLS remains deployment work |
| Used/expired ticket rows are not purged | LOW | NOT IMPLEMENTED | Potential unbounded table growth |
| API key hashes use SHA-256 | LOW / CONDITIONAL | ACCEPTED WITH REQUIREMENT | Safe only for high-entropy random API keys; do not use human-selected secrets |
| PostgreSQL logical backup/restore rehearsal | RELEASE GATE | VERIFIED IN CI — POSTGRESQL 16 ONLY | Backup, checksum, restore into a fresh empty DB, Event/Outbox integrity and refusal safeguards passed in run 47553430268 |
| PostgreSQL Event/Outbox reconstruction of lost Redis Streams | RELEASE GATE | FIXED / VERIFIED IN CI | Staged rebuild, atomic stream switch, Event-ID inventory, delivered-event exclusion and dead-letter reconstruction; run 47576956435 |
| RPO/RTO, encrypted off-host copy, scheduling, retention and alerting | RELEASE GATE | NOT IMPLEMENTED / NOT MEASURED | No operational policy or production rehearsal |

## Implemented security hardening

- HTTP request bodies capped at 1 MiB by default (configurable); oversized requests return 413.
- Redis Lua script atomically increments and expires fixed-window rate counters.
- Defaults: 120 event writes per project per 60 seconds and 30 WebSocket tickets per project per 60 seconds.
- Event creation, manual replay and ticket minting are throttled.
- Rate limiting fails closed with HTTP 503 if Redis is unavailable.
- Browser WebSocket Origin must exactly match \`HAMYLION_WS_ALLOWED_ORIGINS\`; empty allowlist rejects browser-origin connections.
- Compose passes all settings; \`.env.example\` documents the configuration.

## Implemented PostgreSQL DR v1

- Opt-in Compose maintenance service; it does not start with the normal application profile.
- Custom-format logical backup with \`pg_dump\`, \`pg_restore --list\`, SHA-256 sidecar, metadata and completion marker.
- Backup refuses Event/Outbox orphan or active-event-without-Outbox inconsistencies.
- Restore only accepts a separate \`restore_*\` database, checks archive checksum/structure, refuses non-empty targets and restores in one transaction.
- Post-restore integrity check verifies Event/Outbox relationships and migration table presence.
- Backup files are mode 0600 and the local backup directory mode 0700; backup directory is excluded from Git.
- CI runs matched PostgreSQL 16 client tools against an ephemeral PostgreSQL 16 service.

## Verified CI evidence

### Security hardening

- [GitHub Actions run 47539902168](https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/47539902168)
- Tested code commit: \`da9ee734363fc7656403f749baa8a360701b5783\`
- PostgreSQL 16 + Redis 7 integration suite: **13 passed, 0 failed**
- Full Docker Compose build/startup, migration, API health and runtime DB role privilege assertions: PASS.

### Reliability + DR v1

- [GitHub Actions run 47553430268](https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/47553430268)
- Tested code/workflow commit: \`fa73808ae658949617d16990c515357b8cbcfa4a\`
- Static validation: PASS (Python compile, Compose YAML, \`sh -n\`, \`git diff --check\`).
- PostgreSQL 16 + Redis 7 reliability integration tests: PASS.
- PostgreSQL 16 backup/restore rehearsal: PASS.
- Corrupted archive checksum rejection: PASS.
- Populated restore target refusal: PASS.
- Full Docker Compose build/startup, migration completion and API \`/health\`: PASS.
- Test DB and service containers were ephemeral CI resources. No production database or user volume was used.


### Redis Stream reconstruction

- [GitHub Actions run 47576956435](https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/47576956435)
- Tested implementation commit: \`4195a2793347aa6f42c24f3121ee253d9db7195a\`
- PostgreSQL 16 + Redis 7 integration suite: **19 passed, 0 failed**.
- Static validation: PASS.
- PostgreSQL backup/restore job: PASS.
- Full Compose build/startup, migration completion and API health: PASS.
- Redis reconstruction tests cover queued/dispatched/processing and dead-letter recovery, delivered-event exclusion, missing Outbox repair, non-empty stream refusal, completion inventory verification, orphan Outbox refusal and interrupted staging restart.
- CI uses ephemeral service containers; no production Redis or PostgreSQL data was accessed.


## Verification still required

- Redis AOF persistence/off-host backup, automatic loss detection, Redis host/volume recovery, and scheduled recovery drills. Stream reconstruction from PostgreSQL Outbox and worker-group recreation are implemented and CI-tested, but do not replace AOF backups.
- Re-provisioning and verification of database roles/grants after restoring a logical dump; dump uses \`--no-owner --no-acl\`.
- Encrypted off-host backup copy is NOT IMPLEMENTED; only local encrypted archives exist. Provider/bucket credentials were not supplied and no provider was selected.
- Restore access control and private-key escrow/rotation policy are not implemented beyond the read-only container mount.
- Scheduled backups, retention policy, alerting and automated recovery drills are NOT IMPLEMENTED.
- Define and measure RPO/RTO with timed restore rehearsals and representative database sizes.
- Production reverse-proxy ticket redaction, TLS policy and remote exposure review.
- API-key rotation/revocation and audit trail before external tenant onboarding.
- Cleanup/retention for expired and consumed WebSocket ticket rows.
- Dependency and secret scans; rate-limit concurrency, multi-node API and Redis-failover tests.
- Load/soak, multi-node failure and isolated staging checks.

## Release decision

**NOT PRODUCTION READY.** PostgreSQL logical backup/restore and PostgreSQL-to-Redis Stream reconstruction are verified in controlled CI environments, but Redis AOF/off-host backup, automated detection, measured RPO/RTO and production recovery drills remain incomplete. No merge, PR, production deployment, paid service, or modification of the original working branch was performed.


## Encrypted backup branch delta

`security/hamylion-encrypted-backups-v1` adds age-encrypted PostgreSQL backup output, a separate restore-only runner with read-only private-key mount, and a CI workflow for encrypted round-trip/tamper checks. The branch remains isolated and unmerged. Latest encrypted backup/restore CI passed in [run 47639590818](https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/47639590818), tested commit `a1ed059d751701dd04fc249ed86c70dba9404ea1`. The separate HAMYLION Core CI also passed in [run 47639590822](https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/47639590822). The broader reliability workflow's static validation and PostgreSQL/Redis integration jobs passed; backup-restore and Compose startup were still running at the time this audit was refreshed. Off-site replication, private-key escrow/rotation, scheduled drills, and measured RPO/RTO remain NOT IMPLEMENTED / NOT VERIFIED.
