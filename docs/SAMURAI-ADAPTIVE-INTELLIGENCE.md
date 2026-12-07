# SAMURAI Adaptive Intelligence — Router V1

## Status

- Deterministic expert classification: implemented in `core/expert-router.js`.
- Automated tests: implemented in `core/expert-router.test.js`.
- Authenticated API route (`POST /api/expert-router/route`): implemented; provider/model dispatch: not implemented.
- Learning from production outcomes: not implemented.
- Automatic prompt/model updates: explicitly out of scope.

## Design

The router borrows the specialization principle from sparse Mixture-of-Experts systems, but it is a conventional deterministic application-layer router. It does not train or host a foundation model.

Supported expert labels:

| Expert | Intended work |
| --- | --- |
| Code | Code review, debugging, regression-test design |
| Security | Threat modeling, security review, risk analysis |
| Revenue | Lead analysis, offer design, sales-process review |
| Research | Source review, evidence synthesis, fact checking |
| Vision | Image and document visual analysis |
| General | General reasoning and planning |

## Safety contract

1. Routing is classification only. It does not call a model or external provider.
2. It does not read or write files, run commands, browse, send messages, pay, deploy, or merge.
3. High-impact action language sets `risk=high` and `policy=human_approval_required`.
4. The result includes a schema version, confidence, reasons, and alternative expert labels. The confidence value is a heuristic derived from keyword-match counts; it is not a calibrated probability and must not be interpreted as routing accuracy.
5. Unknown tasks route to General rather than guessing a specialist.

## API protection

- The authenticated route has an in-memory, per-IP rate limit, configurable with `EXPERT_ROUTER_RATE_LIMIT_WINDOW_MS` and `EXPERT_ROUTER_RATE_LIMIT_MAX` (defaults: 60 seconds and 30 requests).
- The limiter is process-local: it resets on restart and is not shared across multiple server instances. Production deployments with multiple instances need a shared limiter at the gateway or datastore layer.
- The global JSON parser currently permits bodies up to 16 MB; the task classifier separately rejects task strings longer than 12,000 characters. A tighter route-specific body limit remains a hardening opportunity.

## Next measurable stage

Collect an explicitly consented evaluation dataset and benchmark routing accuracy against human-labeled tasks before connecting provider dispatch. Any future dispatch must have per-provider budget limits, timeouts, data classification, and explicit approval for external side effects.
