"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createEvidenceLedger } = require("./evidence");
const { createToolRegistry } = require("./tools");

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x10-evidence-signature-"));
  return { dir, file: path.join(dir, "evidence.jsonl"), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("Ed25519 evidence signatures verify with a separately supplied public key", () => {
  const pair = crypto.generateKeyPairSync("ed25519");
  const f = tempFile();
  try {
    const signer = createEvidenceLedger(f.file, {
      privateKey: pair.privateKey.export({ type: "pkcs8", format: "pem" }),
      requireSignature: true
    });
    signer.append({ type: "TASK_CREATED", taskId: "task-1" });
    signer.append({ type: "STEP_VERIFIED", taskId: "task-1" });
    const verifier = createEvidenceLedger(f.file, {
      publicKey: pair.publicKey.export({ type: "spki", format: "pem" }),
      requireSignature: true
    });
    assert.equal(verifier.verify().ok, true);
    assert.equal(verifier.verify().signed, true);
    assert.equal(verifier.verify().records, 2);
  } finally {
    f.cleanup();
  }
});

test("Ed25519 signature detects a rewritten record even if its hash chain is recomputed", () => {
  const pair = crypto.generateKeyPairSync("ed25519");
  const f = tempFile();
  try {
    const signer = createEvidenceLedger(f.file, {
      privateKey: pair.privateKey.export({ type: "pkcs8", format: "pem" }),
      requireSignature: true
    });
    signer.append({ type: "TASK_CREATED", taskId: "task-1" });
    const row = JSON.parse(fs.readFileSync(f.file, "utf8"));
    row.entry.type = "FORGED";
    const { hash, signature, keyId, ...body } = row;
    const forgedHash = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
    const forgedRecord = { ...body, hash: forgedHash, signature, keyId };
    fs.writeFileSync(f.file, JSON.stringify(forgedRecord) + "\n");
    const verifier = createEvidenceLedger(f.file, {
      publicKey: pair.publicKey.export({ type: "spki", format: "pem" }),
      requireSignature: true
    });
    assert.equal(verifier.verify().ok, false);
    assert.equal(verifier.verify().reason, "RECORD_SIGNATURE_INVALID");
  } finally {
    f.cleanup();
  }
});

test("signature-required ledger fails closed without a private key", () => {
  const f = tempFile();
  try {
    const ledger = createEvidenceLedger(f.file, { requireSignature: true });
    assert.throws(
      () => ledger.append({ type: "MUST_NOT_APPEND_UNSIGNED" }),
      /EVIDENCE_SIGNING_PRIVATE_KEY_REQUIRED/
    );
  } finally {
    f.cleanup();
  }
});

test("browser.read forwards AbortSignal and task context to adapter", async () => {
  const controller = new AbortController();
  let received = null;
  const registry = createToolRegistry({
    store: { health: () => ({ ok: true }) },
    browserAdapter: {
      async run(input, context) {
        received = { input, context };
        return { ok: true };
      }
    }
  });
  await registry.get("browser.read").run({ url: "https://example.com" }, {
    taskId: "task-ctx",
    signal: controller.signal
  });
  assert.equal(received.context.taskId, "task-ctx");
  assert.equal(received.context.signal, controller.signal);
});

test("evidence ledger rejects a public key that does not match the signing private key", () => {
  const signer = crypto.generateKeyPairSync("ed25519");
  const unrelated = crypto.generateKeyPairSync("ed25519");
  const f = tempFile();
  try {
    assert.throws(
      () => createEvidenceLedger(f.file, {
        privateKey: signer.privateKey.export({ type: "pkcs8", format: "pem" }),
        publicKey: unrelated.publicKey.export({ type: "spki", format: "pem" }),
        requireSignature: true
      }),
      /EVIDENCE_SIGNING_KEY_MISMATCH/
    );
  } finally {
    f.cleanup();
  }
});
