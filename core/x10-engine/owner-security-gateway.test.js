"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const {
  createOwnerAuthorization, createOwnerRequestEnvelope, publicKeyInfo,
  ROTATION_SCHEMA, ROTATION_AUDIENCE, ACTIVATION_SCHEMA
} = require("./owner-authorization");
const { signEnvelope, canonicalize } = require("./device-signatures");
const { createOwnerSecurityRouter } = require("./owner-security-gateway");
const { ENVELOPE_HEADER, SIGNATURE_HEADER } = require("./owner-auth-middleware");
const { createOwnerRecovery, createRecoverySetEnvelope, createRecoveryChallengeRequestEnvelope, createRecoveryProofEnvelope } = require("./owner-recovery");

async function fixture(t, { requireSecureTransport = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-owner-gateway-"));
  const owner = crypto.generateKeyPairSync("ed25519");
  const ownerPublicKeyPem = owner.publicKey.export({ type: "spki", format: "pem" });
  const ownerPrivateKeyPem = owner.privateKey.export({ type: "pkcs8", format: "pem" });
  const authorization = createOwnerAuthorization({
    dbPath: path.join(dir, "owner.sqlite"), ownerPublicKeyPem
  });
  const app = express();
  app.use((req, _res, next) => { req.requestId = crypto.randomUUID(); next(); });
  app.use(express.json({
    limit: "16mb",
    verify(req, _res, buffer) { req.rawBody = Buffer.from(buffer); }
  }));
  app.use("/api/x10/owner", createOwnerSecurityRouter({
    authorization, requireSecureTransport, max: 20
  }));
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
    url: `http://127.0.0.1:${server.address().port}`,
    authorization, ownerPublicKeyPem, ownerPrivateKeyPem
  };
}

function signedRequest(f, route, body, requestId = crypto.randomUUID()) {
  const rawBody = Buffer.from(JSON.stringify(body));
  const now = Date.now();
  const envelope = createOwnerRequestEnvelope({
    ownerPublicKeyPem: f.ownerPublicKeyPem,
    requestId, method: "POST", path: route,
    bodySha256: crypto.createHash("sha256").update(rawBody).digest("hex"),
    issuedAtMs: now, expiresAtMs: now + 20_000
  });
  return {
    rawBody,
    headers: {
      "content-type": "application/json",
      [ENVELOPE_HEADER]: Buffer.from(canonicalize(envelope), "utf8").toString("base64url"),
      [SIGNATURE_HEADER]: signEnvelope(envelope, f.ownerPrivateKeyPem, "OWNER_AUTH")
    }
  };
}

function send(url, route, request) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = http.request({
      hostname: target.hostname, port: target.port, path: route, method: "POST",
      headers: { ...request.headers, "content-length": request.rawBody.length }
    }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: JSON.parse(Buffer.concat(chunks).toString("utf8"))
      }));
    });
    req.on("error", reject);
    req.end(request.rawBody);
  });
}

test("owner gateway stages and activates key rotation only with signed owner requests", async t => {
  const f = await fixture(t);
  const next = crypto.generateKeyPairSync("ed25519");
  const nextPublic = next.publicKey.export({ type: "spki", format: "pem" });
  const nextPrivate = next.privateKey.export({ type: "pkcs8", format: "pem" });
  const currentOwnerKeyId = f.authorization.health().ownerKeyId;
  const rotation = {
    schema: ROTATION_SCHEMA, audience: ROTATION_AUDIENCE,
    rotationId: crypto.randomUUID(), currentOwnerKeyId,
    newOwnerKeyId: publicKeyInfo(nextPublic).keyId,
    issuedAtMs: Date.now(), expiresAtMs: Date.now() + 120_000
  };
  const stageBody = {
    envelope: rotation,
    currentOwnerSignature: signEnvelope(rotation, f.ownerPrivateKeyPem, "OWNER_KEY_ROTATION"),
    newOwnerPublicKeyPem: nextPublic,
    newOwnerProofSignature: signEnvelope(rotation, nextPrivate, "OWNER_KEY_ROTATION")
  };
  const stagePath = "/api/x10/owner/key-rotation/stage";
  const staged = await send(f.url, stagePath, signedRequest(f, stagePath, stageBody));
  assert.equal(staged.status, 201, JSON.stringify(staged.body));
  assert.equal(staged.body.rotation.state, "PENDING");
  assert.equal(staged.headers["cache-control"], "no-store");

  const activation = {
    schema: ACTIVATION_SCHEMA, audience: ROTATION_AUDIENCE,
    rotationId: rotation.rotationId, currentOwnerKeyId,
    newOwnerKeyId: rotation.newOwnerKeyId,
    issuedAtMs: Date.now(), expiresAtMs: Date.now() + 120_000
  };
  const activatePath = "/api/x10/owner/key-rotation/activate";
  const activateBody = {
    envelope: activation,
    ownerSignature: signEnvelope(activation, f.ownerPrivateKeyPem, "OWNER_KEY_ROTATION")
  };
  const activated = await send(f.url, activatePath, signedRequest(f, activatePath, activateBody));
  assert.equal(activated.status, 200, JSON.stringify(activated.body));
  assert.equal(activated.body.rotation.state, "ACTIVATED");
  assert.equal(f.authorization.health().ownerKeyId, rotation.newOwnerKeyId);
});

test("owner gateway rejects missing signatures and durably rejects request replay", async t => {
  const f = await fixture(t);
  const route = "/api/x10/owner/key-rotation/stage";
  const body = {};
  const signed = signedRequest(f, route, body, crypto.randomUUID());
  const missing = await send(f.url, route, { rawBody: signed.rawBody, headers: { "content-type": "application/json" } });
  assert.equal(missing.status, 401);

  const first = await send(f.url, route, signed);
  assert.equal(first.status, 400);
  assert.equal(first.body.error.code, "OWNER_ROTATION_BODY_INVALID");
  const replay = await send(f.url, route, signed);
  assert.equal(replay.status, 409);
  assert.equal(replay.body.error.code, "OWNER_REQUEST_REPLAY");
});

test("owner gateway requires HTTPS when deployed with its production default", async t => {
  const f = await fixture(t, { requireSecureTransport: true });
  const route = "/api/x10/owner/key-rotation/stage";
  const response = await send(f.url, route, { rawBody: Buffer.from("{}"), headers: { "content-type": "application/json" } });
  assert.equal(response.status, 426);
  assert.equal(response.body.error.code, "OWNER_HTTPS_REQUIRED");
});

test("owner gateway fails closed when owner authorization is not configured", async t => {
  const app = express();
  app.use("/api/x10/owner", createOwnerSecurityRouter());
  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const route = "/api/x10/owner/key-rotation/stage";
  const response = await send(`http://127.0.0.1:${server.address().port}`, route, {
    rawBody: Buffer.from("{}"), headers: { "content-type": "application/json" }
  });
  assert.equal(response.status, 503);
  assert.equal(response.body.error.code, "OWNER_AUTH_NOT_CONFIGURED");
});


test("Core server mounts the owner gateway and fails closed without owner configuration", async t => {
  const { spawn } = require("node:child_process");
  const net = require("node:net");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-core-gateway-smoke-"));
  const portServer = net.createServer();
  await new Promise((resolve, reject) => {
    portServer.once("error", reject);
    portServer.listen(0, "127.0.0.1", resolve);
  });
  const port = portServer.address().port;
  await new Promise(resolve => portServer.close(resolve));

  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(port),
      DATA_DIR: dir,
      CORE_API_KEY: "gateway-smoke-test-key",
      TELEGRAM_WEBHOOK_SECRET: "gateway-smoke-test-webhook",
      SAMURAI_OWNER_PUBLIC_KEY_PEM: "",
      SAMURAI_OWNER_KEY_ID: "",
      SAMURAI_OWNER_AUTH_DB_PATH: ""
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { output += chunk; });
  t.after(async () => {
    if (child.exitCode === null) child.kill("SIGTERM");
    if (child.exitCode === null) await new Promise(resolve => child.once("exit", resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const deadline = Date.now() + 10_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error("Core exited before startup: " + output);
    try {
      const response = await new Promise((resolve, reject) => {
        const req = http.get(`http://127.0.0.1:${port}/health`, res => {
          res.resume();
          res.on("end", () => resolve(res.statusCode));
        });
        req.on("error", reject);
      });
      if (response === 200) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, "Core did not become ready: " + output);

  const response = await new Promise((resolve, reject) => {
    const req = http.request({
      hostname: "127.0.0.1", port,
      path: "/api/x10/owner/key-rotation/stage",
      method: "POST",
      headers: { "content-type": "application/json", "content-length": 2 }
    }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({
        status: res.statusCode,
        body: JSON.parse(Buffer.concat(chunks).toString("utf8"))
      }));
    });
    req.on("error", reject);
    req.end("{}");
  });
  assert.equal(response.status, 503);
  assert.equal(response.body.error.code, "OWNER_AUTH_NOT_CONFIGURED");

  const deviceResponse = await new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path: "/api/x10/devices/pairing/challenge", method: "POST", headers: { "content-type": "application/json", "content-length": 2 } }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
    });
    req.on("error", reject);
    req.end("{}");
  });
  assert.equal(deviceResponse.status, 503);
  assert.equal(deviceResponse.body.error.code, "DEVICE_PAIRING_NOT_CONFIGURED");
});


test("Core recovery routes require one recovery key for challenge and two for completion", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-owner-recovery-http-"));
  const owner = crypto.generateKeyPairSync("ed25519");
  const ownerPublicKeyPem = owner.publicKey.export({ type: "spki", format: "pem" });
  const ownerPrivateKeyPem = owner.privateKey.export({ type: "pkcs8", format: "pem" });
  const dbPath = path.join(dir, "owner.sqlite");
  const authorization = createOwnerAuthorization({ dbPath, ownerPublicKeyPem });
  const recovery = createOwnerRecovery({ dbPath });
  const recoveryKeys = Array.from({ length: 3 }, () => crypto.generateKeyPairSync("ed25519")).map(pair => ({
    publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }),
    privateKeyPem: pair.privateKey.export({ type: "pkcs8", format: "pem" })
  }));
  const setEnvelope = createRecoverySetEnvelope({
    ownerKeyId: authorization.health().ownerKeyId,
    recoveryPublicKeys: recoveryKeys.map(key => key.publicKeyPem),
    issuedAtMs: Date.now() - 1000,
    expiresAtMs: Date.now() + 120_000
  });
  recovery.enroll({
    envelope: setEnvelope,
    ownerSignature: signEnvelope(setEnvelope, ownerPrivateKeyPem, "OWNER_RECOVERY"),
    recoveryPublicKeys: recoveryKeys.map(key => key.publicKeyPem)
  });
  const app = express();
  app.use((req, _res, next) => { req.requestId = crypto.randomUUID(); next(); });
  app.use(express.json({
    limit: "16mb",
    verify(req, _res, buffer) { req.rawBody = Buffer.from(buffer); }
  }));
  app.use("/api/x10/owner", createOwnerSecurityRouter({
    authorization, recovery, requireSecureTransport: false, max: 20
  }));
  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    try { recovery.close(); } catch {}
    try { authorization.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${server.address().port}`;

  const challengePath = "/api/x10/owner/recovery/challenge";
  const recoveryKeyId = publicKeyInfo(recoveryKeys[0].publicKeyPem).keyId;
  const challengeRequest = createRecoveryChallengeRequestEnvelope({
    recoveryKeyId,
    issuedAtMs: Date.now(),
    expiresAtMs: Date.now() + 120_000
  });
  const denied = await send(url, challengePath, {
    rawBody: Buffer.from(JSON.stringify({ requestEnvelope: challengeRequest, recoverySignature: "invalid" })),
    headers: { "content-type": "application/json" }
  });
  assert.equal(denied.status, 401);

  const challengeBody = {
    requestEnvelope: challengeRequest,
    recoverySignature: signEnvelope(challengeRequest, recoveryKeys[0].privateKeyPem, "OWNER_RECOVERY_CHALLENGE_REQUEST")
  };
  const issued = await send(url, challengePath, {
    rawBody: Buffer.from(JSON.stringify(challengeBody)),
    headers: { "content-type": "application/json" }
  });
  assert.equal(issued.status, 201, JSON.stringify(issued.body));
  assert.equal(issued.headers["cache-control"], "no-store");
  const replayed = await send(url, challengePath, {
    rawBody: Buffer.from(JSON.stringify(challengeBody)),
    headers: { "content-type": "application/json" }
  });
  assert.equal(replayed.status, 409);
  assert.equal(replayed.body.error.code, "OWNER_RECOVERY_CHALLENGE_REQUEST_REPLAY");

  const nextOwner = crypto.generateKeyPairSync("ed25519");
  const nextPublic = nextOwner.publicKey.export({ type: "spki", format: "pem" });
  const nextPrivate = nextOwner.privateKey.export({ type: "pkcs8", format: "pem" });
  const proofEnvelope = createRecoveryProofEnvelope({
    challenge: issued.body.challenge,
    newOwnerPublicKeyPem: nextPublic,
    issuedAtMs: Date.now(),
    expiresAtMs: Date.now() + 120_000
  });
  const recoverySignatures = recoveryKeys.slice(0, 2).map(key => ({
    keyId: publicKeyInfo(key.publicKeyPem).keyId,
    signature: signEnvelope(proofEnvelope, key.privateKeyPem, "OWNER_RECOVERY")
  }));
  const completePath = "/api/x10/owner/recovery/complete";
  const completeBody = {
    challenge: issued.body.challenge,
    proofEnvelope,
    recoverySignatures,
    newOwnerPublicKeyPem: nextPublic,
    newOwnerProofSignature: signEnvelope(proofEnvelope, nextPrivate, "OWNER_RECOVERY")
  };
  const completed = await send(url, completePath, {
    rawBody: Buffer.from(JSON.stringify(completeBody)),
    headers: { "content-type": "application/json" }
  });
  assert.equal(completed.status, 200, JSON.stringify(completed.body));
  assert.equal(completed.body.recovery.threshold, "2-of-3");
  assert.equal(authorization.health().ownerKeyId, publicKeyInfo(nextPublic).keyId);
});
