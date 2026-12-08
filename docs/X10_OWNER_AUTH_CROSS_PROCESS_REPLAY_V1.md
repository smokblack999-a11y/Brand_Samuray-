# X10 Owner Auth — cross-process replay race regression

Status: test-only branch stacked on PR #231.

## Purpose

Verify that two independent Node.js processes racing to authorize the same signed owner request cannot both consume it.

## Test design

1. Initialize a temporary SQLite owner authorization database.
2. Generate an ephemeral Ed25519 key pair and one request bound to method, path, and raw-body digest.
3. Start two independent Node.js child processes. Each opens its own SQLite authorization connection.
4. Both signal readiness and wait on a shared filesystem gate.
5. Release both processes; each submits the identical signed request.
6. Require exactly one authorization success and exactly one `OWNER_REQUEST_REPLAY` rejection.

## Boundaries

This is a two-process, same-host SQLite race regression. It does not prove multi-host coordination, distributed fencing, network-filesystem safety, universal power-loss guarantees, production HTTP integration, TLS/proxy correctness, Android Keystore behavior, or physical-device operation.

Only temporary files and ephemeral test keys are used. No production server wiring, real credentials, network listener, merge, deployment, or paid service is involved.
