"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ALLOWED_SCOPES = new Set([
  "tasks:create", "tasks:read", "tasks:plan", "tasks:run", "tasks:approve", "tasks:stop"
]);

function b64url(value) {
  return Buffer.from(value).toString("base64url");
}

function loadPrivateKey(options = {}) {
  const inline = options.privateKeyPem ?? process.env.CORE_ENGINE_ED25519_PRIVATE_KEY ?? "";
  const keyFile = process.env.CORE_ENGINE_ED25519_PRIVATE_KEY_FILE || "";
  const pem = String(inline || (keyFile ? fs.readFileSync(path.resolve(keyFile), "utf8") : "")).replace(/\\n/g, "\n").trim();
  if (!pem) throw new Error("CORE_ENGINE_ED25519_PRIVATE_KEY or CORE_ENGINE_ED25519_PRIVATE_KEY_FILE is not configured");
  const key = crypto.createPrivateKey(pem);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Core Engine signing key must be Ed25519");
  return key;
}

function publicKeyBase64url(privateKey) {
  const key = crypto.createPublicKey(privateKey);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Core Engine signing key must be Ed25519");
  const der = key.export({ format: "der", type: "spki" });
  return der.subarray(-32).toString("base64url");
}

function createEngineAssertion({
  scope,
  taskId = null,
  approved = undefined,
  subject = "samurai-core-gateway",
  ttlSeconds = 45,
  now = Math.floor(Date.now() / 1000),
  privateKeyPem,
  keyId = process.env.CORE_ENGINE_KEY_ID || "",
  issuer = process.env.CORE_ENGINE_ISSUER || "samurai-core",
  audience = process.env.CORE_ENGINE_AUDIENCE || "samurai-engine"
} = {}) {
  if (!ALLOWED_SCOPES.has(scope)) throw new Error("Unsupported Engine scope");
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 60) throw new Error("Assertion TTL must be between 1 and 60 seconds");
  if (!Number.isInteger(now) || now < 0) throw new Error("Invalid assertion clock");
  if (!keyId || !/^[A-Za-z0-9._-]{1,64}$/.test(keyId)) throw new Error("CORE_ENGINE_KEY_ID is not configured or invalid");
  if (typeof subject !== "string" || !subject.trim() || subject.length > 256) throw new Error("Invalid assertion subject");
  if (taskId !== null && (typeof taskId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(taskId))) throw new Error("Invalid task ID");
  if (scope === "tasks:approve" && typeof approved !== "boolean") throw new Error("Approval assertion requires an explicit boolean decision");
  if (scope !== "tasks:approve" && approved !== undefined) throw new Error("Approval decision is only valid for tasks:approve");

  const privateKey = loadPrivateKey({ privateKeyPem });
  const header = { alg: "EdDSA", typ: "JWT", kid: keyId };
  const claims = {
    iss: issuer,
    aud: audience,
    sub: subject,
    iat: now,
    nbf: now,
    exp: now + ttlSeconds,
    jti: crypto.randomUUID(),
    scope
  };
  if (taskId !== null) claims.task_id = taskId;
  if (scope === "tasks:approve") claims.approved = approved;

  const encodedHeader = b64url(JSON.stringify(header));
  const encodedClaims = b64url(JSON.stringify(claims));
  const signingInput = encodedHeader + "." + encodedClaims;
  const signature = crypto.sign(null, Buffer.from(signingInput, "ascii"), privateKey);
  return signingInput + "." + b64url(signature);
}

module.exports = { createEngineAssertion, publicKeyBase64url, ALLOWED_SCOPES };
