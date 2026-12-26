# SAMURAI X10 P0 Hardening — 2026-12-20

This branch is an isolated hardening layer based on the reviewed PR #278 head.
It does not modify `main`, PR #278, or any existing branch.

## Changes in this slice

### 1. Browser cancellation propagation

`browser.read` now forwards the task context (including `AbortSignal`) to
`browserAdapter.run(input, context)`. This closes the context-loss bug between
Task Engine and Browser Adapter. It does not prove that every Playwright/network
operation stops immediately; that still requires integration tests against a
running Computer Agent.

### 2. Optional Ed25519 evidence signatures

The Evidence Ledger can sign each record's SHA-256 hash using Ed25519.

Configuration:
- `X10_EVIDENCE_PRIVATE_KEY`: PEM-encoded Ed25519 private key, supplied through
  a secret manager or protected runtime environment; never commit it.
- `X10_EVIDENCE_PUBLIC_KEY`: PEM-encoded trusted public key for verification.
- `X10_EVIDENCE_REQUIRE_SIGNATURE=true`: fail closed if a private signing key
  is unavailable and reject unsigned records during verification.

The private key can be used to derive the public key if the public key is not
separately configured. For independent verification, configure the public key
separately on the verifier and protect/pin it outside the evidence file.

Example key generation (run in a secure environment; keep the private key
outside the repository):
```sh
openssl genpkey -algorithm ED25519 -out x10-evidence-private.pem
openssl pkey -in x10-evidence-private.pem -pubout -out x10-evidence-public.pem
```

The ledger stores a key fingerprint (`keyId`) and signature alongside each
record. Verification checks the hash chain, fingerprint, and Ed25519 signature.
A party able to replace both the ledger and the verifier's trusted public key
can still defeat this trust model; production requires an independently
controlled trust anchor, key rotation procedure, backups, and access controls.

**Migration warning:** enabling signature-required mode on an existing ledger
containing unsigned records causes verification to fail closed. Back up and
deliberately migrate or start a new signed ledger; do not silently rewrite
historical evidence.

## Explicitly not solved by this branch

- DNS rebinding / TOCTOU is not closed by URL allowlists or Playwright routing
  alone. Production must enforce egress policy outside the browser process
  (network namespace/container firewall/proxy with destination-IP validation
  at connect time) and test redirects, IPv4/IPv6, DNS changes, WebSockets,
  service workers, and browser subprocess traffic.
- Historical state at this document's 2026-12-20 snapshot: Computer Agent jobs
  were described as in-memory only. On the later X11 integration branch, the
  inspected `computer-agent/src/server.js` uses `createJobStore()`, persists
  job snapshots and recovery context, and calls `recoverInterrupted()` at
  startup. The server `Map` holds cancellation controllers, not authoritative
  job records. See `docs/X11-UNIFIED-EXECUTION-TRANSACTION-CONTRACT.md` for
  the later verified baseline and remaining gaps.
- No real Samsung A54, production deployment, or external trust-anchor test is
  claimed by CI.
- Browser actions remain read-only (`navigate` and `read`) by policy.

## Acceptance status

- CODE EXISTS: context forwarding and Ed25519 record signing/verification.
- TEST ADDED: separate-public-key verification, rewritten-record forgery test,
  missing-key fail-closed test, and task-context propagation test.
- NOT VERIFIED: full repository CI until workflows finish on this branch.
- BLOCKED: production-grade browser egress isolation and durable Computer Agent
  job storage remain separate engineering tasks.
