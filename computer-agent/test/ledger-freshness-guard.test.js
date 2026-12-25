"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createEvidenceTrustStore, canonical } = require("../src/evidence-trust-store");
const { createLedgerFreshnessGuard } = require("../src/ledger-freshness-guard");

test("accepts a pinned offline checkpoint only for the exact current ledger head", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-freshness-"));
  const provider = crypto.generateKeyPairSync("ed25519");
  const checkpointKey = crypto.generateKeyPairSync("ed25519");
  const registry = { verifier: {
    keyId: "provider-key",
    publicKeyPem: provider.publicKey.export({ type: "spki", format: "pem" }),
    allowedMethods: ["provider_read_api"],
    notBefore: "2026-01-01T00:00:00.000Z",
    notAfter: "2027-01-01T00:00:00.000Z"
  }};
  const ledgerPath = path.join(dir, "evidence.jsonl");
  const store = createEvidenceTrustStore({ registry, ledgerPath });
  function signedEnvelope() {
    const payload = {
      schema: "samurai-x10-signed-evidence/v1",
      keyId: "provider-key",
      verifierId: "verifier",
      evidenceId: crypto.randomUUID(),
      nonce: crypto.randomBytes(24).toString("hex"),
      issuedAt: new Date(Date.now() - 1000).toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      jobId: "job-1",
      operationFingerprint: "sha256:" + "a".repeat(64),
      targetFingerprint: "sha256:" + "b".repeat(64),
      state: "not_applied",
      method: "provider_read_api",
      providerReferenceDigest: "c".repeat(64)
    };
    return { ...payload, signature: crypto.sign(null, Buffer.from(canonical(payload)), provider.privateKey).toString("base64url") };
  }
  const envelope = signedEnvelope();
  store.verifyAndRecord(envelope);
  const checkpoint = store.createCheckpoint({
    keyId: "offline-checkpoint-v1",
    privateKeyPem: checkpointKey.privateKey.export({ type: "pkcs8", format: "pem" })
  });
  const guard = createLedgerFreshnessGuard({
    trustStore: store,
    checkpointPublicKeyPem: checkpointKey.publicKey.export({ type: "spki", format: "pem" }),
    checkpointKeyId: "offline-checkpoint-v1",
    checkpointJson: JSON.stringify(checkpoint)
  });
  assert.equal(guard.assertCurrent({ sequence: 1, hash: store.inspect().headHash }).sequence, 1);
  store.verifyAndRecord(signedEnvelope());
  assert.throws(() => guard.assertCurrent(), { code: "EVIDENCE_CHECKPOINT_HEAD_MISMATCH" });
  assert.throws(() => guard.assertCurrent({ sequence: 1, hash: checkpoint.headHash }), { code: "LEDGER_FRESHNESS_DECISION_STALE" });
  fs.rmSync(dir, { recursive: true, force: true });
});

test("fails closed on malformed or wrong-key checkpoint configuration", () => {
  const trustStore = { inspect: () => ({ ok: true, headSequence: 0, headHash: "0".repeat(64) }) };
  const pub = crypto.generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" });
  assert.throws(() => createLedgerFreshnessGuard({
    trustStore, checkpointPublicKeyPem: pub, checkpointKeyId: "k", checkpointJson: "{"
  }), { code: "LEDGER_FRESHNESS_CHECKPOINT_JSON_INVALID" });
  assert.throws(() => createLedgerFreshnessGuard({
    trustStore, checkpointPublicKeyPem: pub, checkpointKeyId: "k", checkpointJson: JSON.stringify({ keyId: "other" })
  }), { code: "LEDGER_FRESHNESS_CHECKPOINT_KEY_MISMATCH" });
});

test("remote authority freshness is checked against the live ledger head", async () => {
  let observed;
  const guard = createLedgerFreshnessGuard({
    trustStore: { inspect: () => ({ ok: true, headSequence: 9, headHash: "9".repeat(64) }) },
    authorityClient: {
      async fetchCurrent(head) {
        observed = head;
        return { authoritySequence: 4, keyId: "authority-key", keysetVersion: 2 };
      }
    }
  });
  const result = await guard.assertCurrentWithAuthority({ sequence: 9, hash: "9".repeat(64) });
  assert.deepEqual(observed, { sequence: 9, headHash: "9".repeat(64) });
  assert.equal(result.authoritySequence, 4);
  await assert.rejects(
    () => guard.assertCurrentWithAuthority({ sequence: 8, hash: "8".repeat(64) }),
    { code: "LEDGER_FRESHNESS_DECISION_STALE" }
  );
});
