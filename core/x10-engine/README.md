# SAMURAI X10 Engine Runtime v1

This is the first independently testable runtime slice of SAMURAI X10. It is not a general-purpose autonomous agent yet.

## Runtime loop

`QUEUED -> PLANNING -> RUNNING -> VERIFYING -> COMPLETED | BLOCKED | FAILED`

Interrupted in-flight work is moved to `RECOVERY_REQUIRED`. Unknown in-flight tool outcomes are not replayed automatically.

## Current capability

- Persistent local task store (atomic JSON replacement, exclusive directory lock for writers, restrictive file mode, 5 MiB store limit; if a process crashes while holding the lock, writes fail closed after a timeout and require operator inspection before lock removal).
- Atomic task claim under the store lock: only one engine instance can transition a `QUEUED` task into `PLANNING`; concurrent attempts are rejected.
- Recovery checks the recorded local process owner and does not mark a task from a live process as interrupted. Unknown outcomes after the owner process exits are not replayed automatically.
- Offline rule planner with one supported intent: inspect engine/host health.
- Optional local Ollama planner (`X10_PLANNER_PROVIDER=ollama`, `X10_OLLAMA_MODEL=<installed-model>`); Ollama endpoint is restricted to loopback addresses. No cloud provider is used by this planner.
- Explicitly registered read-only `core.health` tool; tools are enabled only when their registry entry declares `enabled: true`.
- Bounded execution (maximum five steps, 2,000-character goal, 32 KiB tool output).
- Kill Critic result validation and SHA-256 proof receipt.
- Recovery classification after process restart.
- No arbitrary shell, filesystem, network, app-control, payment, or account operations.

## Local model configuration

Set `X10_PLANNER_PROVIDER=ollama` and `X10_OLLAMA_MODEL` to an installed local Ollama model. `OLLAMA_BASE_URL` defaults to `http://127.0.0.1:11434`; non-loopback endpoints are rejected. The model output is parsed as bounded JSON and must match the exact step schema. A model cannot expand the tool allowlist.

## Extension contract

Future planners must return a validated list of registered tool calls. Each tool is an isolated module entry in `tools.js` and must declare `enabled`, `risk`, `idempotent`, `timeoutMs`, and `run`. Add a tool by implementing its module, registering its contract, and adding focused tests; remove it by deleting the registration/module and its tests. Disable an existing tool without editing code using `X10_DISABLED_TOOLS=core.health` (comma-separated IDs); disabling is fail-closed and applies to planning, execution, health reporting, and recovery. The planner cannot enable unregistered tools. Any non-read-only capability requires a separate approval policy and explicit review before registration. Never register unrestricted shell execution as a default tool.

## Status

CODE EXISTS. The generic planner, Android host bridge, background worker/scheduler, encrypted-at-rest storage, and device-level integration are not implemented in v1.
