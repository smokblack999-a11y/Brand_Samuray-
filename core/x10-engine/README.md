# SAMURAI X10 Engine Runtime v1

This is the first independently testable runtime slice of SAMURAI X10. It is not a general-purpose autonomous agent yet.

## Runtime loop

`QUEUED -> PLANNING -> RUNNING -> VERIFYING -> COMPLETED | BLOCKED | FAILED`

Interrupted in-flight work is moved to `RECOVERY_REQUIRED`. Unknown in-flight tool outcomes are not replayed automatically.

## Current capability

- Persistent local task store (atomic JSON replacement, restrictive file mode; single-process only).
- Offline rule planner with one supported intent: inspect engine/host health.
- Allowlisted read-only `core.health` tool.
- Bounded execution (maximum five steps, 2,000-character goal, 32 KiB tool output).
- Kill Critic result validation and SHA-256 proof receipt.
- Recovery classification after process restart.
- No arbitrary shell, filesystem, network, app-control, payment, or account operations.

## Extension contract

Future planners must return a validated list of registered tool calls. Tools must declare risk, idempotency, and timeout. Any non-read-only capability requires a separate approval policy before it can be enabled. Never register unrestricted shell execution as a default tool.

## Status

CODE EXISTS. The generic planner, Android host bridge, background worker/scheduler, multi-process locking, encrypted-at-rest storage, and device-level integration are not implemented in v1.
