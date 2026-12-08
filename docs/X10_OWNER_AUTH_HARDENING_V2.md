# X10 Owner Auth Hardening V2 — bounded rate limiting

Status: isolated hardening branch stacked on PR #227. No production server wiring.

## Changes

- Global Core rate limiter now validates its configuration and key generator.
- Key values are limited to 256 characters and must be strings or numbers.
- Bucket storage has a configurable hard ceiling (`maxBuckets`, default 10,000).
- Owner-auth protection uses a lower dedicated ceiling (`maxBuckets`, default 2,048).
- When a new identity arrives at capacity, the limiter fails closed with HTTP 503 and `RATE_LIMIT_CAPACITY`; it does not allocate another bucket.
- Per-identity expiry is checked on access. Background map cleanup is amortized to at most once per second and uses a monotonic clock (`performance.now`) rather than wall-clock time.
- Clock failure and key-generator failure produce controlled responses without exposing internal exception details.

## Operational trade-off

A hard ceiling prevents unbounded memory growth, but it can temporarily reject legitimate new identities when the ceiling is reached. This is intentional fail-closed behavior. The owner-auth default of 2,048 identities must be tuned from observed traffic before production exposure. Do not raise it without memory/load measurements.

The rate limiter is process-local. It does not coordinate limits across multiple Core replicas, and it is not a substitute for edge/WAF controls. If Express trusts a reverse proxy, `req.ip` is only reliable when the proxy boundary and forwarded-header sanitization are verified. Do not enable `TRUST_PROXY` without that verification.

## Validation scope

Regression tests cover per-key thresholds, bucket capacity, invalid keys, key-generator exceptions, configuration validation, expiry/capacity reuse, clock failure, and owner-auth limiter capacity.

CI is still required. This does not establish production performance, distributed rate limiting, DDoS resistance, or a security certification.

## Explicit non-goals

- No changes to `server.js` or route authentication.
- No pairing/rotation HTTP endpoints or owner UI.
- No TLS/proxy deployment changes.
- No Android Keystore, transport, or remote device actions.
- No merge, deployment, secrets, or paid services.
