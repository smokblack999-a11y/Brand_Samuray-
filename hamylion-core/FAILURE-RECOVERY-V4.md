# HAMYLION Failure Recovery v4

## Scope

This increment validates crash windows in the existing at-least-once event pipeline. It does not change delivery semantics to exactly-once.

## Implemented corrections

- Delivery ACK now locks the Event row and clears any active worker lease.
- A late worker failure checks the durable event state and cannot move an already delivered event back to queued or dead-letter.
- Existing Outbox lease recovery remains responsible for republishing rows whose publisher died after claiming them.

## Fault-injection scenarios

| Scenario | Injected failure | Expected recovery | CI result |
|---|---|---|---|
| Publisher crash after Redis XADD | Terminate before PostgreSQL marks Outbox published | Lease expires; publisher sends again; duplicate is tolerated | PASS |
| Worker crash after WebSocket send | Terminate before DB finalization and Redis ACK | Pending stream message is reclaimed; expired processing lease is re-armed | PASS |
| Outbox re-publication after worker recovery | Re-arm Outbox while original Redis message remains pending | Duplicate stream message is consumed and ACKed without another dispatch | PASS |
| Delivery ACK / late worker exception | ACK arrives before a worker failure finalizes | Delivered state remains authoritative | PASS |

## Verified CI evidence

- GitHub Actions run: [47422465777](https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/47422465777)
- Commit tested: `3121b1b908b9fbda19bd19090c56c543069ab0f9`
- PostgreSQL 16 + Redis 7 integration suite: **10 passed, 0 failed**
- Python compilation: PASS
- Compose YAML validation: PASS
- Full Docker Compose build/startup: PASS
- Migration container exit code: 0
- API `/health` check: PASS
- Compose cleanup: PASS

## Semantics and remaining risk

- The pipeline is at-least-once. A crash after Redis accepted an XADD but before PostgreSQL recorded publication can create duplicate stream entries.
- A crash after WebSocket send but before the durable worker transition can result in the client receiving the same event again. Clients must deduplicate by `event_id`.
- Deterministic fault injection is not equivalent to host-level process kill, power loss, disk failure, or multi-node network partition testing.
- WebSocket send is not a business-level completion receipt; only the authenticated application ACK marks the event delivered.
- The test suite uses isolated CI services; it is not a production staging environment.

## Release gate

**NOT PRODUCTION READY.** Before merge/deployment, still require:
1. Reverse-proxy and infrastructure log review for ticket and credential leakage.
2. Backup/restore rehearsal and migration rollback/forward strategy.
3. Load, soak, and multi-worker/multi-node failure tests.
4. Isolated staging deployment with real service configuration and monitoring.
5. Explicit review of API client compatibility with one-use WebSocket tickets.

The working branch `feat/x10thinc-hamylion-v3` remains separate. No merge, production deployment, or paid infrastructure was performed.
