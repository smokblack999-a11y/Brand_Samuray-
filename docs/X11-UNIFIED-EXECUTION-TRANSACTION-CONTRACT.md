# SAMURAI X11 — Unified Execution Transaction Contract

**Status:** SPECIFICATION — not implemented by this document  
**Version:** 1.0.0  
**Date:** 2026-12-27  
**Base:** `x10-p0-7-6-independent-rollback-witness-20261226` @ `e7b16337ac43926691cebdd5e093d4042f6b1efb`

## 1. Purpose

Define a compatibility contract that connects the existing X10 Task Engine, Agent Control, NEXUS resource policy, Computer Agent job/recovery path, and existing evidence/trust components into one auditable execution lifecycle.

This is an integration contract, not a replacement runtime. It does not introduce a second task engine, resource manager, evidence ledger, recovery governor, or policy engine.

## 2. Verified baseline facts

The inspected base contains:

- `core/x10-engine/engine.js`: task creation, planning, execution, state transitions, tool registry checks, Kill Critic and evidence integration.
- `core/x10-engine/store.js`: file-backed task store, exclusive directory lock, atomic replacement, and task-version compare-and-swap.
- `core/x10-engine/tools.js`: explicit tool registry; current runtime only admits enabled read-only tools.
- `computer-agent/src/job-store.js`: durable job snapshot, revision/version checks, locked writes and fsync-backed persistence.
- `computer-agent/src/reconciliation.js`: deterministic classification of trusted observations; requires at least two independent verifier identities by default.
- `computer-agent/src/recovery-governor.js`: decision-only recovery gate; does not retry or perform external writes.
- Existing P0.4–P0.7 trust, checkpoint authority, freshness and rollback-witness components.

Important baseline limits: `core/x10-engine/README.md` describes X10 as a bounded runtime with one supported health-inspection intent and no arbitrary shell, filesystem, network, app-control, payment, or account operations. In the inspected `computer-agent/src/server.js`, the server actually creates `createJobStore()`, calls `recoverInterrupted()` at startup, persists admission, persists the immutable recovery attempt context before browser launch, and uses the store for job reads and writes. The server's `Map` contains cancellation controllers, not the authoritative job records. This makes the statement in `core/x10-engine/P0-HARDENING.md` that jobs remain only in an in-memory Map stale relative to the inspected server implementation. The existing Job Store provides durable snapshots and version checks, but not a dedicated append-only per-action dispatch journal.

## 3. Architectural ownership

| Concern | Existing owner | X11 contract |
|---|---|---|
| Task identity and lifecycle | X10 Engine | Remains canonical for X10 tasks |
| Agent admission and authorization | Agent Control / existing policy | Must authorize before dispatch |
| Resource reservation | NEXUS | Must reserve before execution; no parallel budget ledger |
| External execution | Registered adapters / Computer Agent | Adapter executes only the admitted operation |
| Durable Computer Agent jobs | Computer Agent job-store | Must be wired into all relevant transitions |
| Unknown external outcome | Computer Agent reconciliation / recovery governor | No blind replay |
| Evidence integrity and trust | Existing Evidence / P0.4–P0.7 components | Reuse existing trust anchors and ledgers |
| Final task verification | X10 Critic / HARD988 / X42 | Executor cannot self-assign VERIFIED |

No ownership transfer is implied. Integration must use explicit versioned interfaces.

## 4. Canonical execution envelope

An admitted operation MUST be represented by an immutable envelope:

```json
{
  "schema": "samurai.execution-envelope/v1",
  "execution_id": "uuid",
  "task_id": "uuid",
  "task_version": 1,
  "tenant_id": "tenant-id",
  "actor": { "type": "agent", "id": "agent-id" },
  "target": {
    "adapter_id": "adapter-id",
    "resource_id": "stable-resource-id",
    "resource_version": "observed-version"
  },
  "operation": {
    "name": "adapter.operation",
    "input_digest": "sha256:<64-lowercase-hex>",
    "idempotency_key": "stable-key"
  },
  "authorization": {
    "lease_id": "lease-id",
    "policy_version": "policy-version",
    "approval_digest": null
  },
  "reservation": {
    "reservation_id": "reservation-id",
    "limit_units": 1
  },
  "created_at": "UTC RFC3339 timestamp",
  "contract_digest": "sha256:<64-lowercase-hex>"
}
```

Requirements:

1. The envelope is validated by the trusted runtime, not by the planner.
2. The digest covers canonical serialization of all security-relevant fields.
3. A change to task version, target, operation, input digest, permissions, approval, or reservation invalidates the prior authorization.
4. Secrets and raw credentials MUST NOT be embedded in the envelope or evidence payload.
5. Tenant identity is mandatory before multi-tenant execution is enabled. Until tenant isolation is proven, the runtime must remain single-tenant or explicitly tenant-disabled.

## 5. Execution state model

The contract defines operation states separately from existing task states. Existing task enums MUST NOT be renamed as part of the first integration slice.

- `PREPARED`: envelope validated; no external side effect has been dispatched.
- `AUTHORIZED`: current policy and capability lease permit this exact envelope.
- `RESERVED`: NEXUS reservation is durable and bound to execution_id.
- `DISPATCH_INTENT_RECORDED`: durable intent is recorded before adapter invocation.
- `IN_FLIGHT`: adapter invocation has started.
- `OUTCOME_UNKNOWN`: caller cannot establish whether the external effect occurred.
- `RECONCILING`: trusted observations are being gathered and evaluated.
- `APPLIED`: external effect is independently confirmed.
- `NOT_APPLIED`: external non-application is independently confirmed; this is NOT retry authorization.
- `VERIFICATION_PENDING`: effect is known but task acceptance criteria are not yet proven.
- `VERIFIED`: independent verifier confirms all required acceptance criteria.
- `REJECTED`: authorization or validation failed before dispatch.
- `QUARANTINED`: trust, evidence, schema, or state integrity is uncertain.
- `FAILED_FINAL`: failure is established and no automatic retry is allowed.
- `CANCELLED`: cancellation is confirmed before dispatch or by an adapter-specific cancellation proof.

Allowed high-level path:

`PREPARED → AUTHORIZED → RESERVED → DISPATCH_INTENT_RECORDED → IN_FLIGHT`

From `IN_FLIGHT`:
- confirmed effect → `APPLIED`;
- confirmed no effect → `NOT_APPLIED`;
- ambiguous response, timeout, worker loss, or transport break → `OUTCOME_UNKNOWN`.

From `OUTCOME_UNKNOWN`:
- enter `RECONCILING`;
- only trusted, scope-bound, fresh, independently attributable observations can resolve the state;
- conflict or insufficient quorum → `QUARANTINED`;
- confirmed applied → `APPLIED`;
- confirmed not applied → `NOT_APPLIED`, followed by a separate owner-controlled retry decision.

No transition from `OUTCOME_UNKNOWN` directly to dispatch is permitted. No automatic replay is authorized by `NOT_APPLIED` alone.

## 6. Transaction protocol: journaled saga, not a fictional distributed ACID transaction

The current stores are separate components. This contract does not claim atomic commit across the X10 JSON store, Computer Agent job store, NEXUS reservation storage, evidence ledger, and external provider.

The first integration MUST use a journaled saga:

1. Validate the immutable execution envelope.
2. Obtain authorization for the exact envelope digest.
3. Reserve resources through NEXUS using execution_id as the idempotency scope.
4. Persist dispatch intent in the durable execution journal.
5. Invoke the adapter with the same execution_id and idempotency key.
6. Persist the adapter response or `OUTCOME_UNKNOWN`.
7. Reconcile external state when the outcome is uncertain.
8. Verify acceptance criteria independently.
9. Settle or release the NEXUS reservation from measured usage.
10. Close the execution only after evidence and resource settlement are recorded.

Each step MUST be restart-safe. A crash between steps must be recoverable from durable records without assuming the preceding external action failed.

If an adapter/provider does not support idempotency or reliable state lookup, the runtime MUST NOT claim exactly-once execution. It must use at-most-once dispatch with outcome-unknown quarantine and owner review.

## 7. Adapter interface contract

A new adapter interface MUST be introduced only at the integration boundary; existing tool implementations remain unchanged until mapped and tested.

Required logical methods:

- `validate(envelope, context) -> validation_result`
- `dispatch(envelope, context) -> dispatch_result`
- `inspect(envelope, context) -> signed_or_trusted_observation`
- `cancel(envelope, context) -> cancellation_result` (optional; unsupported means cancellation cannot be claimed)
- `capabilities() -> versioned_capability_manifest`

Every adapter manifest declares:
- stable adapter ID and version;
- operation schema version and digest;
- read/write classification;
- idempotency support and scope;
- timeout and cancellation semantics;
- reconciliation method and authoritative reference;
- data egress and secret requirements.

Unknown adapter versions, schema-digest drift, undeclared writes, or missing reconciliation semantics fail closed for state-changing operations.

## 8. Event journal contract

Every state transition MUST append an event with:
- schema version;
- event_id and execution_id;
- task_id and task_version;
- tenant_id (when enabled);
- monotonic sequence within execution;
- event type and UTC timestamp;
- actor identity;
- envelope digest;
- authorization lease and policy version;
- adapter ID/version and operation ID;
- prior event digest and payload digest;
- evidence references, never raw secrets.

The event journal must reject duplicate event IDs, sequence gaps, invalid predecessor hashes, and stale task versions. Each dispatch intent and action result is correlated by a unique operation ID; an unmatched intent remains visible as unresolved after a crash boundary, and a result without a prior matching intent is rejected. The initial X11-01A implementation enforces global sequence/hash continuity and intent/result pairing, but does not yet bind every event to X10 task-version CAS or an independent checkpoint. Hash chaining detects modification but does not by itself prevent whole-ledger replacement or deletion; independent checkpoint authority, rollback witness, protected keys, backups and access control remain required.

## 9. Failure and recovery invariants

1. No dispatch without a valid authorization and durable reservation.
2. No write operation is admitted by a planner's output alone.
3. No retry while external outcome is unknown.
4. No retry based solely on a `NOT_APPLIED` classification; separate policy and idempotency review is required.
5. A task version conflict aborts the transition; callers must reload and re-evaluate.
6. Worker restart must recover from durable job state, not an in-memory Map.
7. Recovery decisions are attestations, not execution permissions.
8. Witness or checkpoint-authority unavailability blocks claims of trust continuity.
9. Evidence is bound to the exact execution envelope digest and target fingerprint.
10. A verifier failure or contradictory observation prevents `VERIFIED`.
11. Reservation settlement is idempotent and must reconcile reserved, consumed, released and unknown units.
12. Destructive rollback is not assumed to undo external side effects; compensation is a separately authorized operation.

## 10. Security boundaries

- The planner is untrusted input. It cannot mint leases, approvals, reservations, verifier identities, or trusted observations.
- Adapter credentials are scoped to the minimum resource and operation permissions.
- Read-only GitHub MCP is the initial integration profile; GitHub Lockdown is supplemental content filtering, not an authorization boundary.
- Browser network isolation must be enforced outside the browser process; URL allowlists alone are insufficient.
- Tenant isolation must be tested across API, task store, job store, evidence, queues, caches and secrets before multi-tenant mode.
- Approval is bound to a digest of the exact operation and target. Any changed diff or target requires new approval.
- No credentials, tokens, private keys or sensitive payloads are written to logs or evidence.

## 11. Observability and economic settlement

For each execution, record:
- reserved units and reservation ID;
- actual provider/tool usage where measurable;
- retry and reconciliation count;
- execution duration and adapter latency;
- terminal state and verifier outcome;
- evidence completeness;
- settlement status.

Do not fabricate monetary cost when provider pricing or usage is unavailable. Distinguish measured cost, estimated cost and unknown cost. A task cannot be marked economically settled while charges or resource consumption remain unknown.

## 12. Integration sequence and acceptance gates

### Slice A — Contract and mapping
- Map existing task/job states to this operation state model.
- Identify the actual durable store used by the Computer Agent server for every transition.
- Map NEXUS reservation and settlement interfaces.
- Map existing evidence and checkpoint references.
- No behavior change.

### Slice B — Durable dispatch journal
- **Implemented as an initial code slice:** `computer-agent/src/execution-journal.js` provides an append-only JSONL event stream with exclusive directory locking, monotonic global sequence, SHA-256 predecessor chain, bounded event payloads, fsync, and fail-closed integrity checks. Dispatch intents and action results are paired by operation ID; unresolved intents remain visible in verification output.
- **Integrated at the Computer Agent boundary:** admission and attempt-start events are recorded; navigation, fill, and click dispatch intents are fsynced before the browser action; action-return events are recorded afterward. At startup, the server obtains a lock-consistent, integrity-verified per-job journal snapshot before recovery.
- **X11-01B recovery classification added:** queued jobs with no dispatch are marked `interrupted_before_attempt`; a running job is marked `interrupted_before_dispatch` only when the journal proves an attempt started and contains zero dispatch intents; any possibly dispatched job, and any legacy running job without sufficient journal facts, remains `outcome_unknown`. No class is automatically replayed. Explicit re-admission is required for pre-dispatch cases; external reconciliation is required for unknown outcomes.
- **Tests added, execution pending:** focused tests cover recovery snapshots, pre-dispatch classification, conservative handling of missing/legacy traces, and rejection of an unverified recovery snapshot, in addition to journal integrity tests. They have not yet been run in a verified CI result.
- **X11-01C crash harness added:** `computer-agent/test/x11-crash-recovery.test.js` launches child Node processes and terminates them at five durable boundaries (queued, attempt-started, dispatch-intent, simulated external effect, action-result). A fresh process then recovers the Job Store and asserts pre-dispatch classification or `outcome_unknown`, no automatic retry, idempotent second startup, and an unchanged simulated effect count. This is a process/storage fault-injection test, not a real Playwright/browser/provider integration test; test execution is still pending.
- **X11-02 real-browser crash harness added:** `computer-agent/test/x11-playwright-crash.integration.test.js` launches the installed Playwright Chromium binary in a child process against a temporary self-signed HTTPS fixture bound to `127.0.0.1`. The test-only runtime override is accepted only when `NODE_ENV=test`; its host validator is restricted to that exact loopback host and fixture port. Four crash points cover attempt-started, durable dispatch intent, browser navigation return, and durable action result. The fixture counts actual HTTP requests; recovery must never replay them. This exercises the real browser navigation path and process restart, but it is not a third-party provider integration and does not prove production network isolation. Production `isAllowedHost` remains unchanged.

### Slice C — NEXUS transaction integration
- Reserve before dispatch.
- Settle/release idempotently.
- Test concurrent reservations, exhausted budget, partial failure and uncertain settlement.

### Slice D — Independent verification
- Bind observations to execution and target fingerprints.
- Enforce verifier independence and freshness.
- Ensure recovery decision does not itself authorize replay.
- Verify witness continuity and checkpoint freshness.

### Slice E — Rollout gate
- Feature-flagged, read-only shadow mode first.
- Then one low-risk adapter and one isolated test repository.
- No production writes, merges, deployment, payments or external customer actions until separately approved.

### Required acceptance tests

- concurrent task claims: one winner;
- stale task version: rejected;
- duplicate event ID: rejected;
- event sequence gap or hash mismatch: quarantined;
- crash before dispatch: safe resume without external effect;
- crash after dispatch before response: `OUTCOME_UNKNOWN`, no blind replay;
- duplicate delivery with provider idempotency: one external effect;
- provider without idempotency: no exactly-once claim;
- lease expiry/revocation: subsequent dispatch blocked;
- changed envelope after approval: authorization invalidated;
- reservation failure: no dispatch;
- budget exhaustion: further dispatch blocked;
- partial settlement: reconciliation required;
- worker restart: durable state recovered;
- verifier conflict or stale evidence: no `VERIFIED`;
- witness unavailable or rollback detected: trust continuity blocked;
- cross-tenant read/write attempt: denied before multi-tenant enablement.

## 13. Explicit non-goals

This contract does not:
- claim the above integration already exists;
- enable new write tools;
- enable GitHub merges or repository policy changes;
- provide distributed ACID semantics across unrelated stores;
- guarantee exactly-once effects for providers without idempotency support;
- make rollback equivalent to undoing an external action;
- authorize production deployment or customer-facing automation.

## 14. Current status

- **CODE EXISTS:** X10 Engine, local task store/CAS, explicit read-only tool registry, Computer Agent Job Store and server integration, reconciliation classifier, recovery governor, P0.4–P0.7 trust components, and the X11 execution journal module.
- **INTEGRATED (code inspection):** Computer Agent server persists job snapshots and recovery context; the X11 journal is verified at startup and provides a lock-consistent per-job recovery snapshot. Startup distinguishes provably pre-dispatch interruptions from jobs whose external effects may have occurred; the latter remain `outcome_unknown`.
- **TESTS ADDED / CI RUNNING:** unit tests cover journal snapshot and restart classification; child-process harnesses cover simulated external effects and real Playwright Chromium navigation against an isolated local HTTPS fixture. The Playwright test is not considered verified until the active GitHub Actions run completes successfully.
- **NOT IMPLEMENTED / NOT VERIFIED:** third-party provider crash-injection integration; atomic cross-store transaction across X10, NEXUS, Computer Agent and evidence; NEXUS reservation/settlement; task-version binding into every journal event; independent witness/checkpoint anchoring of the new journal; provider-side idempotency and external-effect reconciliation.
- **BLOCKED:** production-grade execution claims until those gaps and concurrency, replay, trust-continuity and isolation acceptance tests pass.


## 15. NEXUS execution reservation ledger — initial isolated slice

\`core/nexus-execution-reservations.js\` adds a durable resource-reservation primitive. This is separate from the existing NEXUS repair-state policy: that policy evaluates workflow/resource transitions and is not a quota or accounting ledger.

The new ledger provides:
- budget caps in integer units (no currency or provider pricing assumptions);
- idempotent reservation by \`operationId\`, bound to \`taskId\`, the admitted \`taskVersion\`, and immutable \`envelopeHash\`;
- preallocated dispatch event identity persisted before journal append, followed by a separate journal sequence/hash binding;
- atomic JSON snapshot replacement, exclusive directory locking, fsync, and fail-closed corruption/lock handling;
- a durable dispatch-intent state that must be recorded before the external browser effect;
- \`OUTCOME_UNKNOWN\` reservations remain held until evidence-backed settlement;
- release is permitted only from \`RESERVED\`, before a dispatch intent has been committed;
- settlement requires an evidence hash, cannot exceed the reserved amount, and is idempotent.

### Ordering invariant for the future adapter

1. Read the current X10 task and capture its CAS version.
2. Validate the immutable execution envelope and policy authorization.
3. Reserve NEXUS units for \`(operationId, taskId, taskVersion, envelopeHash)\`.
4. Re-read/claim the X10 task with its expected CAS version; on conflict, release only while the reservation is still \`RESERVED\`.
5. Preallocate a journal event ID and deterministic intent hash; persist the NEXUS dispatch intent with those values before any browser/provider side effect. This immediately makes the reservation non-releasable.
6. Append and fsync the Computer Agent journal intent using that exact preallocated event ID.
7. Bind the returned journal sequence and record hash back into NEXUS; only then may the browser/provider action be invoked.
8. If the outcome is uncertain, mark the reservation \`OUTCOME_UNKNOWN\` and keep units held.
9. Settle only after independently verified evidence; release unused reserved units through settlement.

This sequence is deliberately conservative. If the process stops after NEXUS records dispatch intent but before the Computer Agent journal append, the reservation remains non-releasable and requires reconciliation. If it stops after the journal append but before the NEXUS binding is persisted, the shared event ID lets reconciliation identify the matching record. It may temporarily over-reserve, but it must not falsely release capacity for an effect that could have happened.

### Explicit limits

- **CODE EXISTS:** durable NEXUS reservation ledger and tests.
- **CODE EXISTS:** `core/x10-engine/execution-coordinator.js` coordinates X10 task-version CAS, NEXUS reservation, preallocated Computer Agent journal event identity, durable journal append, and journal-hash binding. Its tests cover stale task versions and quarantine when the task changes after journal binding.
- **NOT INTEGRATED:** the coordinator is not yet wired into `createEngine().runTask()` or the Computer Agent HTTP/browser dispatch path; it is an injected orchestration primitive, not an active runtime gate. No distributed ACID transaction is claimed.
- **VERIFIED (CI):** reservation ledger, X10 coordinator, and Computer Agent journal binding tests passed in GitHub Actions run #52141316811. The Computer Agent suite, including real Chromium crash tests and PostgreSQL tests, passed in run #52141034981.
- **NOT IMPLEMENTED:** a trusted coordinator that performs the X10 CAS check and NEXUS reservation in the required order; signed settlement evidence validation; independent budget authority/witness anchoring; currency/pricing conversion.
- **BLOCKED:** enabling any write-capable provider or production execution until the coordinator and cross-store crash tests are implemented.

The NEXUS ledger records the task version supplied by its caller; it does not independently read or validate the X10 Task Store. The future coordinator must enforce the CAS check and prove that the dispatch envelope still matches the version recorded in the reservation.
