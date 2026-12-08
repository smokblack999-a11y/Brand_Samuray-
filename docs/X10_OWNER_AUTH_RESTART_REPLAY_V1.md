# X10 Owner Auth — restart-persistent replay regression

Status: isolated test-only branch stacked on PR #229.

## Purpose

Prove that a signed owner request consumed by the SQLite authorization ledger remains consumed after the authorization store is closed and recreated against the same database file.

## Test behavior

1. Generate an ephemeral Ed25519 key pair inside the test.
2. Create and sign one short-lived owner request envelope bound to exact method, path, and raw-body SHA-256.
3. Authorize it using a first authorization-store instance.
4. Close that instance, then create a new instance using the same SQLite file and public key.
5. Submit the identical signed request and require `OWNER_REQUEST_REPLAY`.

The test uses a temporary directory and removes it after completion. No production key, secret, network listener, or server wiring is involved.

## Security boundary

This proves process-recreation persistence for the single-process SQLite ledger path exercised by the test. It does not prove multi-process or multi-host coordination, power-loss durability under every filesystem/storage stack, backup/restore behavior, production TLS/proxy correctness, or end-to-end Android owner authentication.

No production routes are mounted. No merge, deployment, main-branch change, or paid service is involved.
