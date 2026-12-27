# X11-06 — Cross-process operation admission protocol

**Status: CODE EXISTS — Computer Agent admission/status endpoints implemented. Full Core-to-Agent dispatch is NOT IMPLEMENTED.**

## Implemented

- `computer-agent/src/x11-operation-protocol.js` defines a canonical JSON envelope digest and validates an operation ID plus its digest against the exact normalized read-only task.
- `POST /v1/jobs` accepts the optional headers `X-Samurai-Operation-Id` and `X-Samurai-Envelope-Hash` in addition to the existing API-key authentication.
- When supplied, the operation ID maps deterministically to a durable job ID. Repeated admission with the same ID and same envelope returns the existing job rather than starting a second run.
- Reusing an operation ID with a different envelope returns HTTP 409.
- `GET /v1/operations/:operationId` provides authenticated status lookup for that durable operation.
- Operation ID and envelope hash are persisted on the job and included in the JOB_ADMITTED journal event.
- Requests without the two operation headers preserve the legacy job-admission behavior.
- Protocol unit tests cover canonical hashing, exact envelope binding, malformed headers, and ID conflict handling.

## Security and consistency boundary

The existing API key remains the authentication mechanism; the envelope digest is an integrity/correlation binding, **not a digital signature** and not proof of caller identity. Deployment must use HTTPS and protect the API key. A separate signed, expiring Core authorization lease is not yet implemented.

The deterministic job ID and durable job-store create lock provide admission idempotency across concurrent requests. If job persistence succeeds but journal append fails, the admission is not treated as a successful duplicate: the endpoint returns an error and the durable record is conservatively blocked where possible.

## Not implemented

- Core-side HTTP client/adapter that constructs and submits this envelope.
- X10 coordinator-to-Computer-Agent dispatch integration.
- One shared journal or cryptographically bridged Core/Agent journal heads.
- Cross-process two-phase acknowledgement or transactional outbox.
- Independent external-effect evidence and signed settlement receipt.
- Multi-process crash-injection integration tests against a live HTTP Agent instance.

Therefore this slice proves the Computer Agent's operation-bound admission and status contract at code/test level, not a complete end-to-end distributed transaction. Automatic replay remains prohibited.
