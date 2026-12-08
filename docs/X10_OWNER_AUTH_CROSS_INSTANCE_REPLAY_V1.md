# X10 Owner Auth — cross-instance replay regression

Status: test-only branch stacked on PR #230.

## Purpose

Exercise the same durable SQLite replay ledger through two independently opened authorization-store instances in one process.

## Test behavior

1. Open two authorization instances against the same SQLite database path.
2. Build one valid Ed25519-signed owner request with a unique request ID.
3. Authorize it through the first instance.
4. Submit the identical request through the second instance.
5. Require `OWNER_REQUEST_REPLAY`.

This checks that replay uniqueness is enforced by the shared SQLite database rather than only by per-instance memory.

## Limits

This is a cross-connection sequential regression, not a true simultaneous multi-process race test, multi-host coordination test, or distributed lock/fencing guarantee. It does not validate power-loss behavior, backup/restore, production HTTP wiring, TLS/proxy topology, Android Keystore, or physical-device behavior.

No production server wiring, routes, credentials, network access, merge, deployment, or paid service is involved.
