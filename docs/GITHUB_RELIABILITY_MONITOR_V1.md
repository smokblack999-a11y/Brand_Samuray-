# SAMURAI GitHub Reliability Monitor V1

## Implementation status

**CODE EXISTS**: read-only Node.js collector and deterministic unit tests.

**NOT IMPLEMENTED**: HTTP route, scheduler, persistent history, Telegram alerts, dashboard, production deployment, and live monitoring. This phase does not modify `server.js` or change runtime behavior.

## Two independent sources

1. UptimeProject API: independent probes, GitHub availability, latency, check metadata, and incident history.
2. GitHub Status API: official component-level status, including Actions, Git Operations, API Requests, Webhooks, and other components.

Combined status is conservative:
- `operational`: both sources report healthy;
- `degraded`: at least one reports degradation and neither reports outage;
- `outage`: at least one reports outage;
- `partial_data`: only one source is available and it reports healthy;
- `unknown`: neither source provides usable status.

The UptimeProject Git endpoint is not GitHub API, Actions, or a specific SAMURAI repository. Provider health must never imply that a CI run or repository operation succeeded.

## API contracts

- `GET https://api.uptimeproject.org/v1/services` — discover the GitHub service ID.
- `GET /v1/services/{id}` — current consensus, availability windows, checks, and probes.
- `GET /v1/services/{id}/incidents?limit=20` — incident history.
- `GET https://www.githubstatus.com/api/v2/status.json` — official rollup.
- `GET https://www.githubstatus.com/api/v2/components.json` — official component statuses.

UptimeProject documents its API as read-only and unauthenticated, with a default five-minute cache policy. No HTML scraping, credentials, or user data are used.

## Usage

```js
const { createGithubReliabilityMonitor } = require("./github-reliability");
const monitor = createGithubReliabilityMonitor();
const snapshot = await monitor.check();
console.log(JSON.stringify(snapshot, null, 2));
```

Node.js 20+ is required for built-in Fetch and AbortController. Fetch is injectable for deterministic tests.

## Safety and limits

- GET-only requests to fixed provider hosts.
- Per-request timeout; no unbounded retries.
- No GitHub token or webhook secret.
- No automatic repair, restart, merge, deployment, or branch mutation.
- Upstream failures remain explicit and never become healthy status.
- Probe-level degradation is preserved even if provider-wide consensus is up.
- No persistence.

## Next integration gate

1. Run `node --test` in `core/`.
2. Review existing auth and rate-limit conventions.
3. Add `GET /api/infra/github` behind `requireApiKey`.
4. Test success, partial failure, timeout, and auth rejection over local HTTP.
5. Only then design scheduled polling and durable incident deduplication. Do not add a background timer to the Core request process until lifecycle and storage ownership are defined.
