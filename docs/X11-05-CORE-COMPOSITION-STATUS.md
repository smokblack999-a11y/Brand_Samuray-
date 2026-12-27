# X11-05 — Core Composition Boundary

**Status:** CODE EXISTS — local Core composition wired; cross-process saga NOT IMPLEMENTED.

## What is wired

- `core/x10-engine/composition.js` is the Core-process composition root.
- It creates one X10 task store and passes that exact store to the X10 engine and execution coordinator.
- It creates a Core-local NEXUS reservation ledger and execution journal.
- Coordination is disabled by default. It is enabled only when `X10_EXECUTION_COORDINATION_ENABLED=true`.
- Opt-in startup requires `X10_EXECUTION_BUDGET_KEY`, `X10_EXECUTION_BUDGET_LIMIT`, and `X10_EXECUTION_BUDGET_UNIT`. Invalid or incomplete values fail startup.
- `core/server.js` uses this composition root and exposes the coordination configuration and component health through the authenticated X10 health endpoint.
- A component health failure returns HTTP 503 from that endpoint.

## Explicit boundary

The Computer Agent is a separate process with its own job store and execution journal. The Core composition root deliberately uses a distinct Core-local journal at `core/data/x11-execution-journal.jsonl` by default (overridable with the existing composition options in code). It does NOT claim that the Core and Computer Agent share one journal, one atomic transaction, or one process-level lock.

No Computer Agent HTTP/browser dispatch is invoked by this composition root. The existing X10 tool registry still admits only `READ_ONLY` tools. No resource-budget metadata is currently assigned to production tools, so enabling the composition alone does not authorize a budgeted external action.

## Verification gate

The added `composition.test.js` covers:
1. default-off behavior;
2. explicit opt-in wiring and local journal scope;
3. missing budget limit rejection;
4. invalid budget key/unit rejection.

The dedicated GitHub Actions workflow is `.github/workflows/x11-runtime-composition.yml`. A green run must be observed before this slice can be called CI-verified.

## Remaining blockers

- No cross-process Core ↔ Computer Agent operation identity and protocol.
- No shared/bridged journal reconciliation contract across the two processes.
- No Agent Control authorization lease binding in the composition path.
- No independent signed settlement evidence or checkpoint anchoring.
- No multi-budget or multi-step resource reservation protocol.
- No write-capable tools, payments, customer messaging, or production external effects.
- No production enablement, PR, merge, or deployment.
