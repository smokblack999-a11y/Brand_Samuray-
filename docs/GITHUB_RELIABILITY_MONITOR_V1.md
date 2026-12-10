# SAMURAI GitHub Reliability Monitor V1

## Implementation status

**CODE EXISTS**: read-only Node.js collector and deterministic unit tests.

**CODE EXISTS**: protected `GET /api/infra/github` route behind `requireApiKey` and a dedicated in-memory rate limiter. The route is opt-in by invocation; no background polling starts.

**CODE EXISTS**: append-only local JSONL incident journal, incident lifecycle reconstruction, duplicate-snapshot suppression, and protected incident-list endpoint.

**CODE EXISTS**: opt-in polling worker with immediate first check, bounded interval, overlap suppression, structured error reporting, and shutdown integration. It is disabled by default. Worker lifecycle and error behavior have unit tests; CI verification is pending for this branch.

**NOT IMPLEMENTED**: Telegram alerts, dashboard, production deployment, and live monitoring validation. No live end-to-end request has been run. Earlier monitor CI and Android Debug APK build/verification passed on the parent feature branch; this does not verify a local Termux run, installation on a Samsung A54, or live provider/API behavior.

## Two independent sources

1. UptimeProject API: independent probes, GitHub availability, latency, check metadata, and incident history.
2. GitHub Status API: official component-level status, including Actions, Git Operations, API Requests, Webhooks, and other components. Component degradation or outage is retained even if the overall status-page rollup still reports operational.

UptimeProject's service consensus and each probe are retained separately. A degraded or down minority probe downgrades the UptimeProject source to `degraded`; all known probes down means `outage`. Missing probe states produce `partial_data`. The raw consensus is still present as `consensusStatus`, so a regional issue is not hidden.

Combined status is conservative:
- `operational`: both sources and known probes report healthy;
- `degraded`: at least one reports degradation and neither reports outage;
- `outage`: at least one reports outage;
- `partial_data`: one or more required evidence groups are missing or incomplete while some usable evidence remains;
- `unknown`: neither source provides usable status.

The UptimeProject Git endpoint is not GitHub API, Actions, or a specific SAMURAI repository. Provider health must never imply that a CI run or repository operation succeeded.

## API contracts

- `GET https://api.uptimeproject.org/v1/services` — discover the GitHub service ID.
- `GET /v1/services/{id}` — current consensus, availability windows, checks, and probes.
- `GET /v1/services/{id}/incidents?limit=20` — incident history.
- `GET https://www.githubstatus.com/api/v2/status.json` — official rollup.
- `GET https://www.githubstatus.com/api/v2/components.json` — official component statuses.

UptimeProject documents its API as read-only and unauthenticated, with a default five-minute cache policy. No HTML scraping, credentials, or user data are used.

## HTTP endpoint

`GET /api/infra/github` requires the existing `X-API-Key` header. It is rate-limited by `INFRA_RATE_LIMIT_MAX` (default 6 requests) per `INFRA_RATE_LIMIT_WINDOW_MS` (default 60 seconds). A successful HTTP response means the collector ran; inspect `reliability.status` and each source state for provider health. A `partial_data` or `unknown` snapshot is not silently converted to `operational`.

## Incident journal

The collector records incident lifecycle events to `DATA_DIR/github-reliability-events.jsonl`. It stores status metadata only, not provider response bodies, repository content, credentials, or user data. The journal is append-only, created with restrictive file permissions where supported, bounded at 10 MiB by default, and fails closed on malformed records or capacity exhaustion. It does not truncate or rotate old evidence automatically. `partial_data` and `unknown` never close an active incident; recovery is recorded only after a fully `operational` snapshot.

Protected route: `GET /api/infra/github/incidents?limit=50`.

## Direct module usage

```js
const { createGithubReliabilityMonitor } = require("./github-reliability");
const monitor = createGithubReliabilityMonitor();
const snapshot = await monitor.check();
console.log(JSON.stringify(snapshot, null, 2));
```

Node.js 20+ is required for built-in Fetch and AbortController. Fetch is injectable for deterministic tests.


## Opt-in polling worker

The Core process can run a supervised in-process polling worker. It is disabled unless `GITHUB_RELIABILITY_POLLING_ENABLED=true` is set. When enabled, Core performs one check immediately after the HTTP server starts, then schedules checks at the configured interval. The default interval is five minutes; values are clamped to 30 seconds through one hour using `GITHUB_RELIABILITY_POLL_INTERVAL_MS`.

The worker skips a timer tick while a previous check or journal write is still in flight, reports only a stable error code (not upstream error text), and stops its timer during SIGTERM/SIGINT shutdown. Graceful shutdown waits for the active check and journal write to settle before closing the HTTP server; a hard-stop timeout remains as a final bound. An active check is not forcibly cancelled; the monitor's per-request timeout bounds upstream calls. The worker uses the existing JSONL journal and adds no package dependency. It remains single-process only; do not enable it on multiple Core replicas sharing the same journal.

Example environment:

```bash
GITHUB_RELIABILITY_POLLING_ENABLED=true
GITHUB_RELIABILITY_POLL_INTERVAL_MS=300000
```

Enabling polling causes outbound read-only requests to UptimeProject and GitHub Status API. Leave it disabled if outbound polling is not intended.

## Safety and limits

- GET-only requests to fixed provider hosts.
- Per-request timeout; no unbounded retries.
- In-memory five-minute snapshot cache (configurable, max one hour) and single-flight coalescing; concurrent callers share one upstream collection.
- Returned snapshots are cloned so callers cannot mutate the cached evidence.
- No GitHub token or webhook secret.
- No automatic repair, restart, merge, deployment, or branch mutation.
- Upstream failures remain explicit and never become healthy status.
- Probe-level degradation and official component-level degradation/outage are preserved even if provider-wide rollup status is up.
- Incident history persists in the local JSONL journal; snapshot cache is process-local and resets on restart.
- Journal writes assume a single Core process. Multi-process deployments require a transactional shared store.
- Journal capacity exhaustion or corruption is surfaced as an explicit 503; old evidence is never truncated automatically.

## Next integration gate

1. Add HTTP integration tests for API-key rejection, rate limiting, response shape, and journal failure behavior.
2. Run a local Core integration check with isolated `DATA_DIR` and test credentials; verify both protected routes and failure responses.
3. Verify the opt-in polling worker under a controlled Core process, including graceful shutdown and the single-process deployment constraint.
4. Add Telegram alerts with incident deduplication and recovery messages only after end-to-end delivery tests.
