# X10 Device Pairing Abuse Controls V1

The device trust SQLite store enforces durable owner-scoped challenge issuance controls inside `BEGIN IMMEDIATE` transactions:

- Maximum 3 unexpired `PENDING` or `PROOF_VERIFIED` challenges per owner.
- Maximum 10 challenge issuances per owner in a 15-minute window.
- Expired challenges are transitioned to `EXPIRED` during issuance cleanup.
- The last issuance timestamp is persisted; clock rollback fails closed.
- Limits are shared by independent SQLite connections and survive process restart when they use the same database file.

The HTTP layer also applies process-local per-IP rate limiting. This is defense in depth, not a distributed WAF or multi-host rate limiter. Deployments with multiple Core hosts must use a shared SQLite file on a supported single-host storage topology or implement a distributed coordination backend before enabling multi-host pairing.
