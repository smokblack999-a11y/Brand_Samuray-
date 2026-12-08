# X10 Owner Auth — Express Integration Contract V1

Status: integration test harness only. This document does not enable owner authorization on production routes.

## Required middleware ordering

For any future owner-protected route, the intended order is:

1. Request ID middleware.
2. Body parser with raw-byte capture (`express.json({ verify(req, res, buffer) { req.rawBody = Buffer.from(buffer); } })`).
3. A rate limiter with a bounded key strategy.
4. `createOwnerAuthMiddleware({ authorization, requireSecureTransport: true })`.
5. The protected route handler.

The signature covers the exact bytes received on the wire. Do not parse and reserialize JSON before hashing or verifying. Do not log request bodies, owner envelopes, signatures, pairing nonces, or private key material.

The test harness in `owner-auth-express.integration.test.js` uses a local HTTP server and disables only the middleware's transport check so it can exercise Express body capture, digest binding, and replay behavior. It is not evidence of TLS deployment. Existing unit tests separately verify that the default middleware rejects requests where `req.secure !== true`.

## HTTPS and reverse-proxy requirements

Production must keep `requireSecureTransport: true`.

Express `req.secure` is true for a TLS socket, or when Express trusts a proxy that reports HTTPS. The existing Core configuration sets `trust proxy` to one hop only when `TRUST_PROXY=true`. That setting is safe only when:
- Core is not directly reachable from untrusted networks around the trusted ingress;
- the ingress removes client-supplied `Forwarded` and `X-Forwarded-Proto` values and writes its own;
- the configured hop count matches the actual trusted proxy topology.

Do not enable `TRUST_PROXY=true` as a generic workaround. If the trusted-proxy boundary cannot be proven, terminate TLS directly at Core or keep owner authorization disabled.

## Current boundary

- Express byte-capture and owner middleware integration: exercised in a test-only app.
- Production `server.js` wiring: NOT IMPLEMENTED.
- Owner pairing/rotation HTTP endpoints and owner UI: NOT IMPLEMENTED.
- Production TLS/proxy topology verification: NOT VERIFIED.
- Android Keystore, authenticated device transport, and remote command execution: NOT IMPLEMENTED.

No production routes should be switched from the existing API-key guard to owner authorization until owner identity, endpoint semantics, TLS termination, bootstrap/recovery, and operational key management have been reviewed independently.
