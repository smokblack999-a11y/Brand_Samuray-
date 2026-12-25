# X10 Owner Auth — cross-process replay race regression

Status: test-only branch stacked on PR #231.

## Purpose

Verify that two independent Node.js processes racing to authorize the same signed owner request cannot both consume it.

## Test design

1. Create and initialize a temporary SQLite owner authorization database.
2. Generate an ephemeral Ed25519 key pair and one valid request bound to its HTTP method, path, and raw-body digest.
3. Start two independent Node.js child processes. Each opens its own authorization-store connection to the same database.
4. Both child processes signal readiness and wait on a shared filesystem gate.
5. Release both processes and let them call `authorize()` with the identical signed request.
6. Require exactly one authorization success and exactly one `OWNER_REQUEST_REPLAY` rejection.

## Security boundaries

This is a two-process, same-host SQLite race regression. It does not prove multi-host coordination, distributed fencing, network-filesystem safety, power-loss guarantees across all storage stacks, production HTTP integration, TLS/proxy correctness, Android Keystore behavior, or physical-device operation.

The test uses temporary files and ephemeral keys only. No production server wiring, real credentials, network listener, merge, deployment, or paid service is involved.
