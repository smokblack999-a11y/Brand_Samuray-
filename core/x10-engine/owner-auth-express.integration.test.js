"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const { createOwnerAuthorization, createOwnerRequestEnvelope } = require("./owner-authorization");
const { signEnvelope, canonicalize } = require("./device-signatures");
const { createOwnerAuthMiddleware, ENVELOPE_HEADER, SIGNATURE_HEADER } = require("./owner-auth-middleware");

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-owner-express-"));
  const pair = crypto.generateKeyPairSync("ed25519");
  const publicKeyPem = pair.publicKey.export({ type: "spki", format: "pem" });
  const privateKeyPem = pair.privateKey.export({ type: "pkcs8", format: "pem" });
  const dbPath = path.join(dir, "owner.sqlite");
  const authorization = createOwnerAuthorization({ dbPath, ownerPublicKeyPem: publicKeyPem });
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({
    limit: "16kb",
    verify(req, _res, buffer) {
      req.rawBody = Buffer.from(buffer);
    }
  }));
  // This HTTP-only harness isolates request-byte/authentication behavior.
  // Production must keep requireSecureTransport=true behind verified TLS.
  app.post("/owner", createOwnerAuthMiddleware({ authorization, requireSecureTransport: false }), (req, res) => {
    res.status(200).json({ ok: true, ownerKeyId: req.ownerAuth.ownerKeyId });
  });
  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    try { authorization.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    authorization,
    publicKeyPem,
    privateKeyPem,
    url: `http://127.0.0.1:${server.address().port}/owner`
  };
}

function signedHeaders(f, rawBody, requestId = crypto.randomUUID()) {
  const now = Date.now();
  const envelope = createOwnerRequestEnvelope({
    ownerPublicKeyPem: f.publicKeyPem,
    requestId,
    method: "POST",
    path: "/owner",
    bodySha256: crypto.createHash("sha256").update(rawBody).digest("hex"),
    issuedAtMs: now,
    expiresAtMs: now + 20_000
  });
  return {
    "content-type": "application/json",
    [ENVELOPE_HEADER]: Buffer.from(canonicalize(envelope), "utf8").toString("base64url"),
    [SIGNATURE_HEADER]: signEnvelope(envelope, f.privateKeyPem, "OWNER_AUTH")
  };
}

function send(url, body, headers) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = http.request({
      hostname: target.hostname,
      port: target.port,
      path: target.pathname,
      method: "POST",
      headers: { ...headers, "content-length": Buffer.byteLength(body) }
    }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString("utf8")
      }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

test("Express JSON verify callback preserves exact bytes for owner signature verification", async t => {
  const f = await fixture(t);
  const rawBody = '{ "challengeId" : "abc", "note":"space-sensitive" }';
  const response = await send(f.url, rawBody, signedHeaders(f, Buffer.from(rawBody)));
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(response.body).ok, true);
  assert.equal(JSON.parse(response.body).ownerKeyId, f.authorization.health().ownerKeyId);
  assert.equal(response.headers["cache-control"], "no-store");
});

test("Express route rejects byte substitution and does not parse-and-reserialize before verification", async t => {
  const f = await fixture(t);
  const signedBody = '{"challengeId":"abc"}';
  const changedBody = '{ "challengeId":"abc" }';
  const response = await send(f.url, changedBody, signedHeaders(f, Buffer.from(signedBody)));
  assert.equal(response.status, 401);
  assert.equal(JSON.parse(response.body).error.code, "OWNER_REQUEST_BINDING_MISMATCH");
});

test("Express route durably rejects a repeated signed request", async t => {
  const f = await fixture(t);
  const rawBody = '{"challengeId":"abc"}';
  const headers = signedHeaders(f, Buffer.from(rawBody), crypto.randomUUID());
  const first = await send(f.url, rawBody, headers);
  const second = await send(f.url, rawBody, headers);
  assert.equal(first.status, 200);
  assert.equal(second.status, 409);
  assert.equal(JSON.parse(second.body).error.code, "OWNER_REQUEST_REPLAY");
});

test("Express JSON parser rejects oversized bodies before owner authorization", async t => {
  const f = await fixture(t);
  const rawBody = JSON.stringify({ payload: "x".repeat(20_000) });
  const response = await send(f.url, rawBody, { "content-type": "application/json" });
  assert.equal(response.status, 413);
  assert.equal(response.status < 500, true);
});
