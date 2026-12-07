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
4. The result includes a schema version, confidence, reasons, and alternative expert labels.
5. Unknown tasks route to General rather than guessing a specialist.

## Next measurable stage

Collect an explicitly consented evaluation dataset and benchmark routing accuracy against human-labeled tasks. Benchmark routing accuracy against human-labeled tasks before connecting provider dispatch. Any future dispatch must have per-provider budget limits, timeouts, data classification, and explicit approval for external side effects.
