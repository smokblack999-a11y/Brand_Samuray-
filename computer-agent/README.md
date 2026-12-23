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

Job metadata and results are persisted in `COMPUTER_AGENT_JOB_STORE` (default `computer-agent/data/jobs.json`). The file-backed store serializes mutations across Node.js processes on a single host using an exclusive lock directory.

**This does not make the worker service multi-process safe.** The active browser controllers are process-local, and startup recovery currently marks every persisted `queued`, `running`, or `cancelling` job as `outcome_unknown`. Therefore, run exactly one Computer Agent server process per job-store file until process ownership/leases and owner-scoped recovery are implemented. Do not point multiple live worker servers at the same file.

On worker restart, interrupted jobs become `outcome_unknown` and are never automatically replayed. Reconcile external state before any separately authorized retry. Corrupt store files and abandoned locks fail closed.

## Important limitations

- Browser request interception and DNS checks are defense-in-depth only. They do not replace network-level egress isolation.
- The reconciliation evaluator is a pure classifier, not an evidence collector. It is not wired into job recovery and does not authenticate arbitrary caller-supplied evidence.
- Do not expose this service publicly or treat it as production-safe until OS/network egress isolation, process ownership, authenticated provider verifiers, durable append-only evidence storage, crash recovery, and end-to-end tests are in place.
