"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");
const { once } = require("node:events");
const { createCheckpointAuthority } = require("../src/checkpoint-authority");
const { createSignedAuthorityKeyset } = require("../src/checkpoint-authority-keyset");
const { createCheckpointAuthorityRouter } = require("../src/checkpoint-authority-http");

function pem(pair, kind) {
  return pair[kind].export({ type: kind === "privateKey" ? "pkcs8" : "spki", format: "pem" });
}
function memoryStore() {
  const rows = new Map();
  const history = new Map();
  return {
    getLatest(id) { return rows.get(id) || null; },
    getHistory(id) { return (history.get(id) || []).slice(); },
    appendIfCurrent({ ledgerId, expectedAuthoritySequence, record }) {
      const current = rows.get(ledgerId) || null;
      if ((current?.checkpoint.authoritySequence || 0) !== expectedAuthoritySequence) return { ok: false };
      rows.set(ledgerId, record);
      const list = history.get(ledgerId) || [];
      list.push(record);
      history.set(ledgerId, list);
      return { ok: true };
    }
  };
}

test("HTTP adapter exposes read endpoints and protects checkpoint publication", async t => {
  const root = crypto.generateKeyPairSync("ed25519");
  const authorityKey = crypto.generateKeyPairSync("ed25519");
  const authority = createCheckpointAuthority({
    authorityId: "authority-http-test", keyId: "key-http",
    signingPrivateKeyPem: pem(authorityKey, "privateKey"), store: memoryStore()
  });
  const keyset = createSignedAuthorityKeyset({
    authorityId: "authority-http-test", version: 1, rootPrivateKeyPem: pem(root, "privateKey"),
    keys: [{ keyId: "key-http", publicKeyPem: pem(authorityKey, "publicKey"),
      notBefore: "2026-01-01T00:00:00.000Z", notAfter: "2027-01-01T00:00:00.000Z" }]
  });
  const app = express();
  app.use(express.json({ limit: "8kb" }));
  app.use(createCheckpointAuthorityRouter({
    authority, keyset,
    publishAuth(req, res, next) {
      if (req.get("authorization") !== "Bearer publish-test-token") return res.status(401).json({ error: "UNAUTHORIZED" });
      next();
    }
  }));
  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const head = { ledgerId: "ledger-http", ledgerSequence: 1, ledgerHeadHash: "d".repeat(64) };
  const denied = await fetch(base + "/v1/checkpoints", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(head)
  });
  assert.equal(denied.status, 401);
  const published = await fetch(base + "/v1/checkpoints", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer publish-test-token" },
    body: JSON.stringify(head)
  });
  assert.equal(published.status, 201);
  const keys = await fetch(base + "/v1/keys");
  assert.deepEqual(await keys.json(), keyset);
  const current = await fetch(base + "/v1/checkpoints/current?ledgerId=ledger-http&nonce=" + "e".repeat(48));
  assert.equal(current.status, 200);
  assert.equal((await current.json()).checkpoint.ledgerSequence, 1);
  const history = await fetch(base + "/v1/checkpoints/history?ledgerId=ledger-http&nonce=" + "f".repeat(48));
  assert.equal(history.status, 200);
  assert.equal((await history.json()).records.length, 1);
});
