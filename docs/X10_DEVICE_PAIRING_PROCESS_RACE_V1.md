# X10 Device Pairing — cross-process issuance race regression

Status: test-only branch stacked on PR #245.

## Purpose

Verify that the durable owner-scoped cap of three active pairing challenges cannot be exceeded by concurrent independent Node.js processes.

## Test design

1. Initialize a temporary SQLite device-trust database.
2. Start four independent Node.js child processes. Each opens its own SQLite connection to the same database.
3. Each child signals readiness and waits on a shared filesystem gate.
4. Release all four children; each attempts to create a pairing challenge for the same owner with the same fixed test clock.
5. Require exactly three accepted challenges and one `PAIRING_PENDING_LIMIT` rejection.
6. Query the database and require exactly three pending challenges and an issuance counter of three.

## Boundaries

This is a same-host, multi-process SQLite race regression. It does not prove multi-host coordination, network-filesystem safety, distributed rate limiting, production traffic behavior, or physical Android device behavior.

Only temporary files and test data are used. No production server, credentials, network listener, merge, deployment, or paid service is involved.
