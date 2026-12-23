"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const SCHEMA = "samurai-x10-signed-evidence/v1";
const LEDGER_SCHEMA = "samurai-x10-evidence-ledger/v1";
const CHECKPOINT_SCHEMA = "samurai-x10-evidence-checkpoint/v1";
const MAX_LEDGER_BYTES = 64 * 1024 * 1024;
const MAX_LEDGER_LINES = 1_000_000;
const LOCK_WAIT_MS = 5000;

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail("EVIDENCE_CANONICAL_VALUE_INVALID");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return "{" + keys.map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  }
  fail("EVIDENCE_CANONICAL_VALUE_INVALID");
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function parseTime(value, code = "EVIDENCE_TIME_INVALID") {
  if (typeof value !== "string" || !value) fail(code);
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) fail(code);
  return time;
}

function text(value, max, code = "EVIDENCE_ENVELOPE_INVALID") {
  if (typeof value !== "string" || !value.trim() || value.length > max || value !== value.trim()) fail(code);
  return value;
}

function safeLedgerRead(file) {
  let stat;
  try { stat = fs.lstatSync(file); }
  catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_LEDGER_BYTES) {
    fail("EVIDENCE_LEDGER_UNSAFE");
  }
  const raw = fs.readFileSync(file, "utf8");
  if (!raw.endsWith("\n")) fail("EVIDENCE_LEDGER_TORN_WRITE");
  const lines = raw.slice(0, -1).split("\n");
  if (lines.length > MAX_LEDGER_LINES) fail("EVIDENCE_LEDGER_LIMIT");
  let previous = "0".repeat(64);
  const records = [];
  for (let i = 0; i < lines.length; i++) {
    let record;
    try { record = JSON.parse(lines[i]); } catch { fail("EVIDENCE_LEDGER_CORRUPT"); }
    if (!record || Object.keys(record).sort().join(",") !== "entry,hash,prevHash,schema,seq" ||
        record.schema !== LEDGER_SCHEMA || record.seq !== i + 1 ||
        record.prevHash !== previous || !record.entry || typeof record.hash !== "string") {
      fail("EVIDENCE_LEDGER_CHAIN_INVALID");
    }
    const entryKeys = [
      "evidenceId", "expiresAt", "issuedAt", "jobId", "keyId", "method", "nonce",
      "operationFingerprint", "payloadDigest", "providerReferenceDigest", "schema",
      "signatureDigest", "state", "targetFingerprint", "verifierId"
    ].sort();
    if (Object.keys(record.entry).sort().join(",") !== entryKeys.join(",") ||
        record.entry.schema !== SCHEMA ||
        !["applied", "not_applied"].includes(record.entry.state) ||
        !/^[a-f0-9]{32,128}$/.test(record.entry.nonce || "") ||
        !/^sha256:[a-f0-9]{64}$/.test(record.entry.operationFingerprint || "") ||
        !/^sha256:[a-f0-9]{64}$/.test(record.entry.targetFingerprint || "") ||
        !/^[a-f0-9]{64}$/.test(record.entry.payloadDigest || "") ||
        !/^[a-f0-9]{64}$/.test(record.entry.signatureDigest || "") ||
        !/^[a-f0-9]{64}$/.test(record.entry.providerReferenceDigest || "")) {
      fail("EVIDENCE_LEDGER_CHAIN_INVALID");
    }
    for (const field of ["evidenceId", "expiresAt", "issuedAt", "jobId", "keyId", "method", "verifierId"]) {
      if (typeof record.entry[field] !== "string" || !record.entry[field]) fail("EVIDENCE_LEDGER_CHAIN_INVALID");
    }
    const issued = parseTime(record.entry.issuedAt, "EVIDENCE_LEDGER_CHAIN_INVALID");
    const expires = parseTime(record.entry.expiresAt, "EVIDENCE_LEDGER_CHAIN_INVALID");
    if (expires <= issued) fail("EVIDENCE_LEDGER_CHAIN_INVALID");
    const body = { schema: record.schema, seq: record.seq, prevHash: record.prevHash, entry: record.entry };
    const expected = sha256(canonical(body));
    if (record.hash !== expected) fail("EVIDENCE_LEDGER_CHAIN_INVALID");
    previous = record.hash;
    records.push(record);
  }
  return records;
}

function acquireLock(lockDir, waitMs) {
  const started = Date.now();
  while (true) {
    let created = false;
    let identity;
    let token;
    try {
      fs.mkdirSync(lockDir, { mode: 0o700 });
      created = true;
      identity = fs.statSync(lockDir);
      token = crypto.randomUUID();
      const ownerPath = path.join(lockDir, "owner.json");
      fs.writeFileSync(ownerPath, JSON.stringify({ token, pid: process.pid, createdAt: new Date().toISOString() }), {
        flag: "wx", mode: 0o600
      });
      const fd = fs.openSync(ownerPath, "r");
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      return () => {
        try {
          const current = fs.statSync(lockDir);
          const owner = JSON.parse(fs.readFileSync(ownerPath, "utf8"));
          if (current.dev === identity.dev && current.ino === identity.ino && owner.token === token) {
            fs.rmSync(lockDir, { recursive: true, force: true });
          }
        } catch {}
      };
    } catch (error) {
      if (created && identity && token) {
        try {
          const current = fs.statSync(lockDir);
          const owner = JSON.parse(fs.readFileSync(path.join(lockDir, "owner.json"), "utf8"));
          if (current.dev === identity.dev && current.ino === identity.ino && owner.token === token) {
            fs.rmSync(lockDir, { recursive: true, force: true });
          }
        } catch {}
      }
      if (error.code !== "EEXIST" && error.code !== "ENOTEMPTY") throw error;
      if (Date.now() - started >= waitMs) fail("EVIDENCE_LEDGER_LOCK_TIMEOUT");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

function validateRegistry(registry) {
  if (!registry || typeof registry !== "object" || Array.isArray(registry)) fail("EVIDENCE_REGISTRY_INVALID");
  const normalized = new Map();
  const seenKeyIds = new Set();
  const seenPublicKeys = new Set();
  for (const [verifierId, config] of Object.entries(registry)) {
    text(verifierId, 128, "EVIDENCE_REGISTRY_INVALID");
    if (!config || typeof config !== "object" || Array.isArray(config)) fail("EVIDENCE_REGISTRY_INVALID");
    const keyId = text(config.keyId, 128, "EVIDENCE_REGISTRY_INVALID");
    if (typeof config.publicKeyPem !== "string" || !config.publicKeyPem.trim() ||
        config.publicKeyPem.length > 8192) fail("EVIDENCE_REGISTRY_INVALID");
    const publicKeyPem = config.publicKeyPem.trim();
    const allowedMethods = config.allowedMethods;
    if (!Array.isArray(allowedMethods) || allowedMethods.length === 0 ||
        allowedMethods.some(method => typeof method !== "string" || !method.trim() || method.length > 80)) {
      fail("EVIDENCE_REGISTRY_INVALID");
    }
    let publicKey;
    try { publicKey = crypto.createPublicKey(publicKeyPem); } catch { fail("EVIDENCE_REGISTRY_KEY_INVALID"); }
    if (publicKey.asymmetricKeyType !== "ed25519") fail("EVIDENCE_REGISTRY_KEY_INVALID");
    const keyFingerprint = sha256(publicKey.export({ type: "spki", format: "der" }));
    if (seenKeyIds.has(keyId) || seenPublicKeys.has(keyFingerprint)) {
      fail("EVIDENCE_REGISTRY_DUPLICATE_KEY");
    }
    seenKeyIds.add(keyId);
    seenPublicKeys.add(keyFingerprint);
    const notBefore = config.notBefore ? parseTime(config.notBefore) : 0;
    const notAfter = config.notAfter ? parseTime(config.notAfter) : Number.MAX_SAFE_INTEGER;
    const revokedAt = config.revokedAt ? parseTime(config.revokedAt) : null;
    if (notAfter <= notBefore) fail("EVIDENCE_REGISTRY_VALIDITY_INVALID");
    normalized.set(verifierId, {
      keyId,
      publicKey,
      allowedMethods: new Set(allowedMethods),
      notBefore,
      notAfter,
      revokedAt
    });
  }
  return normalized;
}

function createEvidenceTrustStore(options = {}) {
  const registry = validateRegistry(options.registry);
  const ledgerPath = path.resolve(text(options.ledgerPath, 4096, "EVIDENCE_LEDGER_PATH_INVALID"));
  const lockDir = ledgerPath + ".lock";
  const waitMs = Math.max(100, Math.min(Number(options.lockWaitMs) || LOCK_WAIT_MS, 30000));
  const maxAgeMs = Math.max(1000, Math.min(Number(options.maxAgeMs) || 5 * 60 * 1000, 24 * 60 * 60 * 1000));
  const maxLifetimeMs = Math.max(1000, Math.min(Number(options.maxLifetimeMs) || 10 * 60 * 1000, 24 * 60 * 60 * 1000));
  const clock = typeof options.clock === "function" ? options.clock : Date.now;

  function verifyEnvelope(envelope) {
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) fail("EVIDENCE_ENVELOPE_INVALID");
    const required = [
      "schema", "keyId", "verifierId", "evidenceId", "nonce", "issuedAt", "expiresAt",
      "jobId", "operationFingerprint", "targetFingerprint", "state", "method", "providerReferenceDigest", "signature"
    ];
    const keys = Object.keys(envelope).sort();
    if (keys.length !== required.length || required.some(key => !Object.hasOwn(envelope, key)) ||
        keys.some(key => !required.includes(key))) fail("EVIDENCE_ENVELOPE_FIELDS_INVALID");
    if (envelope.schema !== SCHEMA || !["applied", "not_applied"].includes(envelope.state)) fail("EVIDENCE_ENVELOPE_INVALID");

    const verifierId = text(envelope.verifierId, 128);
    const config = registry.get(verifierId);
    if (!config) fail("EVIDENCE_VERIFIER_UNKNOWN");
    if (envelope.keyId !== config.keyId) fail("EVIDENCE_KEY_ID_MISMATCH");
    const evidenceId = text(envelope.evidenceId, 128);
    const nonce = text(envelope.nonce, 128);
    if (!/^[a-f0-9]{32,128}$/.test(nonce)) fail("EVIDENCE_NONCE_INVALID");
    const jobId = text(envelope.jobId, 128);
    const operationFingerprint = text(envelope.operationFingerprint, 128);
    const targetFingerprint = text(envelope.targetFingerprint, 128);
    if (!/^sha256:[a-f0-9]{64}$/.test(operationFingerprint) ||
        !/^sha256:[a-f0-9]{64}$/.test(targetFingerprint)) fail("EVIDENCE_FINGERPRINT_INVALID");
    const method = text(envelope.method, 80);
    if (!config.allowedMethods.has(method)) fail("EVIDENCE_METHOD_NOT_ALLOWED");
    const providerReferenceDigest = text(envelope.providerReferenceDigest, 128);
    if (!/^[a-f0-9]{64}$/.test(providerReferenceDigest)) fail("EVIDENCE_REFERENCE_DIGEST_INVALID");

    const issuedAt = parseTime(envelope.issuedAt);
    const expiresAt = parseTime(envelope.expiresAt);
    const now = Number(clock());
    if (!Number.isSafeInteger(now) || issuedAt > now || now - issuedAt > maxAgeMs ||
        expiresAt <= now || expiresAt <= issuedAt || expiresAt - issuedAt > maxLifetimeMs) {
      fail("EVIDENCE_ENVELOPE_EXPIRED_OR_OUTSIDE_WINDOW");
    }
    if (issuedAt < config.notBefore || issuedAt >= config.notAfter ||
        (config.revokedAt !== null && issuedAt >= config.revokedAt)) {
      fail("EVIDENCE_SIGNING_KEY_NOT_VALID");
    }

    const signature = text(envelope.signature, 256);
    if (!/^[A-Za-z0-9_-]+$/.test(signature)) fail("EVIDENCE_SIGNATURE_INVALID");
    const signatureBytes = Buffer.from(signature, "base64url");
    if (signatureBytes.length !== 64 || signatureBytes.toString("base64url") !== signature) fail("EVIDENCE_SIGNATURE_INVALID");

    const payload = {};
    for (const key of required) if (key !== "signature") payload[key] = envelope[key];
    const bytes = Buffer.from(canonical(payload), "utf8");
    let valid = false;
    try { valid = crypto.verify(null, bytes, config.publicKey, signatureBytes); } catch {}
    if (!valid) fail("EVIDENCE_SIGNATURE_INVALID");

    return {
      schema: SCHEMA,
      keyId: config.keyId,
      verifierId,
      evidenceId,
      nonce,
      issuedAt: envelope.issuedAt,
      expiresAt: envelope.expiresAt,
      jobId,
      operationFingerprint,
      targetFingerprint,
      state: envelope.state,
      method,
      providerReferenceDigest,
      payloadDigest: sha256(bytes),
      signatureDigest: sha256(signatureBytes)
    };
  }

  function append(entry) {
    fs.mkdirSync(path.dirname(ledgerPath), { recursive: true, mode: 0o700 });
    const release = acquireLock(lockDir, waitMs);
    try {
      const records = safeLedgerRead(ledgerPath);
      if (records.some(record => record.entry.evidenceId === entry.evidenceId)) fail("EVIDENCE_REPLAY_DETECTED");
      if (records.some(record => record.entry.nonce === entry.nonce)) fail("EVIDENCE_NONCE_REPLAY_DETECTED");
      const previous = records.length ? records[records.length - 1].hash : "0".repeat(64);
      const body = {
        schema: LEDGER_SCHEMA,
        seq: records.length + 1,
        prevHash: previous,
        entry
      };
      const record = { ...body, hash: sha256(canonical(body)) };
      const line = canonical(record) + "\n";
      const flags = fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT |
        (fs.constants.O_NOFOLLOW || 0);
      const fd = fs.openSync(ledgerPath, flags, 0o600);
      try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size + Buffer.byteLength(line) > MAX_LEDGER_BYTES) fail("EVIDENCE_LEDGER_LIMIT");
        if (Number(clock()) >= Date.parse(entry.expiresAt)) fail("EVIDENCE_ENVELOPE_EXPIRED_OR_OUTSIDE_WINDOW");
        const written = fs.writeSync(fd, line, null, "utf8");
        if (written !== Buffer.byteLength(line)) fail("EVIDENCE_LEDGER_TORN_WRITE");
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      const dirFd = fs.openSync(path.dirname(ledgerPath), "r");
      try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
      return record;
    } finally {
      release();
    }
  }

  function verifyAndRecord(envelope) {
    const verified = verifyEnvelope(envelope);
    const record = append(verified);
    return Object.freeze({
      evidenceId: verified.evidenceId,
      verifierId: verified.verifierId,
      state: verified.state,
      operationFingerprint: verified.operationFingerprint,
      targetFingerprint: verified.targetFingerprint,
      observedAt: verified.issuedAt,
      verification: Object.freeze({
        status: "verified",
        method: verified.method,
        reference: verified.providerReferenceDigest
      }),
      ledger: Object.freeze({ sequence: record.seq, entryHash: record.hash })
    });
  }

  function inspect() {
    fs.mkdirSync(path.dirname(ledgerPath), { recursive: true, mode: 0o700 });
    const release = acquireLock(lockDir, waitMs);
    try {
      const records = safeLedgerRead(ledgerPath);
      return Object.freeze({
        ok: true,
        schema: LEDGER_SCHEMA,
        entries: records.length,
        headSequence: records.length,
        headHash: records.length ? records[records.length - 1].hash : "0".repeat(64)
      });
    } finally {
      release();
    }
  }

  // Private checkpoint keys are supplied by an operator at call time. They
  // are never loaded from the verifier registry or persisted by this module.
  function createCheckpoint({ keyId, privateKeyPem } = {}) {
    const checkpointKeyId = text(keyId, 128, "EVIDENCE_CHECKPOINT_KEY_INVALID");
    if (typeof privateKeyPem !== "string" || !privateKeyPem.trim() || privateKeyPem.length > 8192) {
      fail("EVIDENCE_CHECKPOINT_KEY_INVALID");
    }
    let privateKey;
    try { privateKey = crypto.createPrivateKey(privateKeyPem); } catch { fail("EVIDENCE_CHECKPOINT_KEY_INVALID"); }
    if (privateKey.asymmetricKeyType !== "ed25519") fail("EVIDENCE_CHECKPOINT_KEY_INVALID");
    const head = inspect();
    const payload = {
      schema: CHECKPOINT_SCHEMA,
      keyId: checkpointKeyId,
      sequence: head.headSequence,
      headHash: head.headHash,
      createdAt: new Date(Number(clock())).toISOString()
    };
    const signature = crypto.sign(null, Buffer.from(canonical(payload)), privateKey).toString("base64url");
    return Object.freeze({ ...payload, signature });
  }

  return Object.freeze({ verifyAndRecord, inspect, createCheckpoint });
}

function verifyCheckpoint(checkpoint, publicKeyPem, expectedHead) {
  if (!checkpoint || typeof checkpoint !== "object" || Array.isArray(checkpoint)) {
    fail("EVIDENCE_CHECKPOINT_INVALID");
  }
  const required = ["schema", "keyId", "sequence", "headHash", "createdAt", "signature"];
  const keys = Object.keys(checkpoint).sort();
  if (keys.length !== required.length || keys.some(key => !required.includes(key))) {
    fail("EVIDENCE_CHECKPOINT_FIELDS_INVALID");
  }
  if (checkpoint.schema !== CHECKPOINT_SCHEMA ||
      !Number.isSafeInteger(checkpoint.sequence) || checkpoint.sequence < 0 ||
      !/^[a-f0-9]{64}$/.test(checkpoint.headHash || "")) fail("EVIDENCE_CHECKPOINT_INVALID");
  text(checkpoint.keyId, 128, "EVIDENCE_CHECKPOINT_INVALID");
  parseTime(checkpoint.createdAt, "EVIDENCE_CHECKPOINT_INVALID");
  if (typeof publicKeyPem !== "string" || !publicKeyPem.trim() || publicKeyPem.length > 8192) {
    fail("EVIDENCE_CHECKPOINT_KEY_INVALID");
  }
  let publicKey;
  try { publicKey = crypto.createPublicKey(publicKeyPem); } catch { fail("EVIDENCE_CHECKPOINT_KEY_INVALID"); }
  if (publicKey.asymmetricKeyType !== "ed25519") fail("EVIDENCE_CHECKPOINT_KEY_INVALID");
  if (typeof checkpoint.signature !== "string" || !/^[A-Za-z0-9_-]+$/.test(checkpoint.signature)) {
    fail("EVIDENCE_CHECKPOINT_SIGNATURE_INVALID");
  }
  const signature = Buffer.from(checkpoint.signature, "base64url");
  if (signature.length !== 64 || signature.toString("base64url") !== checkpoint.signature) {
    fail("EVIDENCE_CHECKPOINT_SIGNATURE_INVALID");
  }
  const payload = {
    schema: checkpoint.schema,
    keyId: checkpoint.keyId,
    sequence: checkpoint.sequence,
    headHash: checkpoint.headHash,
    createdAt: checkpoint.createdAt
  };
  if (!crypto.verify(null, Buffer.from(canonical(payload)), publicKey, signature)) {
    fail("EVIDENCE_CHECKPOINT_SIGNATURE_INVALID");
  }
  if (expectedHead && (checkpoint.sequence !== expectedHead.sequence ||
      checkpoint.headHash !== expectedHead.headHash)) {
    fail("EVIDENCE_CHECKPOINT_HEAD_MISMATCH");
  }
  return Object.freeze(payload);
}

module.exports = { createEvidenceTrustStore, verifyCheckpoint, canonical, SCHEMA, LEDGER_SCHEMA, CHECKPOINT_SCHEMA };
