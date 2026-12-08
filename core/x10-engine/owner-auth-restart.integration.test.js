"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  createOwnerAuthorization,
  createOwnerRequestEnvelope
} = require("./owner-authorization");
const { signEnvelope } = require("./device-signatures");

test("owner request replay ledger survives authorization store close and reopen", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-owner-restart-"));
  const dbPath = path.join(dir, "owner.sqlite");
  const pair = crypto.generateKeyPairSync("ed25519");
  const ownerPublicKeyPem = pair.publicKey.export({ type: "spki", format: "pem" });
  const ownerPrivateKeyPem = pair.privateKey.export({ type: "pkcs8", format: "pem" });
  let firstStore;
  let reopenedStore;

  t.after(() => {
    try { firstStore?.close(); } catch {}
    try { reopenedStore?.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const rawBody = Buffer.from('{"operation":"read-only-check"}', "utf8");
  const now = Date.now();
  const envelope = createOwnerRequestEnvelope({
    ownerPublicKeyPem,
    requestId: crypto.randomUUID(),
    method: "POST",
    path: "/owner/restart-check",
    bodySha256: crypto.createHash("sha256").update(rawBody).digest("hex"),
    issuedAtMs: now,
    expiresAtMs: now + 20_000
  });
  const signature = signEnvelope(envelope, ownerPrivateKeyPem, "OWNER_AUTH");
  const input = {
    envelope,
    signature,
    method: "POST",
    path: "/owner/restart-check",
    rawBody,
    nowMs: now + 1
  };

  firstStore = createOwnerAuthorization({ dbPath, ownerPublicKeyPem });
  const first = firstStore.authorize(input);
  assert.equal(first.authorized, true);
  firstStore.close();
  firstStore = null;

  reopenedStore = createOwnerAuthorization({ dbPath, ownerPublicKeyPem });
  assert.throws(
    () => reopenedStore.authorize(input),
    error => error && error.code === "OWNER_REQUEST_REPLAY"
  );
  assert.equal(reopenedStore.health().ok, true);
});
