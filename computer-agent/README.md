# SAMURAI Computer Agent (P0)

A loopback-only Playwright worker used by the Core X10 Browser Adapter.

## Security contract

- Listens only on `127.0.0.1`.
- Requires `COMPUTER_AGENT_API_KEY` for job submission and retrieval.
- Requires `COMPUTER_AGENT_ALLOWED_HOSTS`; requested hosts must be a subset of this owner-controlled list.
- Accepts only `navigate` and `read` actions. Mutating actions are rejected.
- Supports authenticated DELETE cancellation for a known running job; cancellation closes the Playwright browser process.
- Uses HTTPS and checks resolved addresses before browser requests.
- Does not accept credentials in URLs or automate passwords, OTPs, payments, account changes, or other mutating actions.

Set the same allowlist in Core's `X10_BROWSER_ALLOWED_HOSTS` and worker's `COMPUTER_AGENT_ALLOWED_HOSTS`.

## Durable job records

Job metadata and results are persisted in `COMPUTER_AGENT_JOB_STORE` (default `computer-agent/data/jobs.json`). On worker restart, queued/running/cancelling jobs become `outcome_unknown` and are not automatically replayed. This adapter is single-process only; run one worker per store file. Corrupt store files fail closed.

## Important limitation

Browser request interception and DNS checks are defense-in-depth only. They do not replace network-level egress isolation. Do not expose this service publicly or treat it as production-safe until container/OS network policy, DNS rebinding defenses, durable job storage, crash recovery, and end-to-end tests are in place.

The store is local-only and must not be shared by multiple worker processes.
