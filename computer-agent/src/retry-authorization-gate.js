"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { canonical } = require("./evidence-trust-store");

const SCHEMA = "samurai-x10-owner-retry-approval/v1";
const LEDGER_SCHEMA = "samurai-x10-retry-permit-ledger/v1";
const MAX_LEDGER_BYTES = 16 * 1024 * 1024;
const MAX_LEDGER_LINES = 100000;
const MAX_PERMIT_LIFETIME_MS = 5 * 60 * 1000;

function fail(code) { throw Object.assign(new Error(code), { code }); }
function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function text(value, max, code) {
  if (typeof value !== "string" || !value.trim() || value !== value.trim() || value.length > max) fail(code);
  return value;
}
function time(value, code) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) ||
      new Date(Date.parse(value)).toISOString() !== value) fail(code);
  return Date.parse(value);
}
function canonicalFingerprint(value) { return /^sha256:[a-f0-9]{64}$/.test(value || ""); }

function readLedger(file) {
  let stat;
  try { stat = fs.lstatSync(file); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_LEDGER_BYTES) fail("RETRY_PERMIT_LEDGER_UNSAFE");
  const raw = fs.readFileSync(file, "utf8");
  if (!raw.endsWith("\n")) fail("RETRY_PERMIT_LEDGER_TORN_WRITE");
  const lines = raw.slice(0, -1).split("\n");
  if (lines.length > MAX_LEDGER_LINES) fail("RETRY_PERMIT_LEDGER_LIMIT");
  let previous = "0".repeat(64);
  const records = [];
  for (let i = 0; i < lines.length; i++) {
    let record;
    try { record = JSON.parse(lines[i]); } catch { fail("RETRY_PERMIT_LEDGER_CORRUPT"); }
    if (!record || Object.keys(record).sort().join(",") !== "entry,hash,prevHash,schema,seq" ||
        record.schema !== LEDGER_SCHEMA || record.seq !== i + 1 ||
        record.prevHash !== previous || !record.entry || typeof record.hash !== "string") {
      fail("RETRY_PERMIT_LEDGER_CHAIN_INVALID");
    }
    const expected = sha256(canonical({
      schema: record.schema, seq: record.seq, prevHash: record.prevHash, entry: record.entry
    }));
    if (record.hash !== expected) fail("RETRY_PERMIT_LEDGER_CHAIN_INVALID");
    previous = record.hash;
    records.push(record);
  }
  return records;
}

function acquireLock(lockDir, waitMs) {
  const started = Date.now();
  while (true) {
    let identity, token, created = false;
    try {
      fs.mkdirSync(lockDir, { mode: 0o700 });
      created = true;
      identity = fs.statSync(lockDir);
      token = crypto.randomUUID();
      const ownerPath = path.join(lockDir, "owner.json");
      fs.writeFileSync(ownerPath, JSON.stringify({ token, pid: process.pid }), { flag: "wx", mode: 0o600 });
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
      if (Date.now() - started >= waitMs) fail("RETRY_PERMIT_LOCK_TIMEOUT");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

function createRetryAuthorizationGate(options = {}) {
  const ownerKeyId = text(options.ownerKeyId, 128, "RETRY_OWNER_KEY_INVALID");
  if (typeof options.ownerPublicKeyPem !== "string" || !options.ownerPublicKeyPem.trim() ||
      options.ownerPublicKeyPem.length > 8192) fail("RETRY_OWNER_KEY_INVALID");
  let ownerPublicKey;
  try { ownerPublicKey = crypto.createPublicKey(options.ownerPublicKeyPem); }
  catch { fail("RETRY_OWNER_KEY_INVALID"); }
  if (ownerPublicKey.asymmetricKeyType !== "ed25519") fail("RETRY_OWNER_KEY_INVALID");

  const ledgerPath = path.resolve(text(options.ledgerPath, 4096, "RETRY_PERMIT_LEDGER_PATH_INVALID"));
  const lockDir = ledgerPath + ".lock";
  const clock = typeof options.clock === "function" ? options.clock : Date.now;
  const waitMs = Math.max(100, Math.min(Number(options.lockWaitMs) || 5000, 30000));

  function validateApproval(job, approval) {
    if (!job || typeof job !== "object" || Array.isArray(job) ||
        typeof job.id !== "string" || !job.id || job.status !== "outcome_unknown") {
      fail("RETRY_JOB_STATE_INVALID");
    }
    const decisions = Array.isArray(job.recoveryDecisions) ? job.recoveryDecisions : [];
    const decision = decisions[decisions.length - 1];
    if (!decision || decision.schema !== "samurai-x10-recovery-decision/v1" ||
        decision.jobId !== job.id || decision.decision !== "confirmed_not_applied" ||
        decision.action !== "owner_review_required" || decision.retryAuthorized !== false ||
        decision.externalWritesAllowed !== false || decision.browserReplayAllowed !== false ||
        !decision.ledgerHead || !Number.isSafeInteger(decision.ledgerHead.sequence) ||
        decision.ledgerHead.sequence < 1 || !/^[a-f0-9]{64}$/.test(decision.ledgerHead.hash || "")) {
      fail("RETRY_RECOVERY_DECISION_NOT_ELIGIBLE");
    }
    if (!approval || typeof approval !== "object" || Array.isArray(approval)) fail("RETRY_APPROVAL_INVALID");
    const required = [
      "schema", "ownerKeyId", "approvalId", "nonce", "issuedAt", "expiresAt",
      "jobId", "jobVersion", "operationFingerprint", "targetFingerprint", "actionClass",
      "idempotencyKey", "idempotencyBasis", "recoveryDecisionDigest",
      "evidenceLedgerSequence", "evidenceLedgerHash", "signature"
    ];
    const keys = Object.keys(approval).sort();
    if (keys.length !== required.length || required.some(k => !Object.hasOwn(approval, k)) ||
        keys.some(k => !required.includes(k))) fail("RETRY_APPROVAL_FIELDS_INVALID");

    if (approval.schema !== SCHEMA || approval.ownerKeyId !== ownerKeyId) fail("RETRY_APPROVAL_INVALID");
    text(approval.approvalId, 128, "RETRY_APPROVAL_INVALID");
    text(approval.nonce, 128, "RETRY_APPROVAL_INVALID");
    if (!/^[a-f0-9]{32,128}$/.test(approval.nonce)) fail("RETRY_APPROVAL_NONCE_INVALID");
    const issued = time(approval.issuedAt, "RETRY_APPROVAL_TIME_INVALID");
    const expires = time(approval.expiresAt, "RETRY_APPROVAL_TIME_INVALID");
    const now = Number(clock());
    if (!Number.isSafeInteger(now) || issued > now || expires <= now ||
        expires <= issued || expires - issued > MAX_PERMIT_LIFETIME_MS) {
      fail("RETRY_APPROVAL_EXPIRED_OR_OUTSIDE_WINDOW");
    }
    if (!Number.isSafeInteger(job.version) || job.version < 1 || approval.jobVersion !== job.version ||
        approval.jobId !== job.id ||
        approval.operationFingerprint !== job.admissionContext?.operationFingerprint ||
        approval.targetFingerprint !== job.admissionContext?.targetFingerprint ||
        !canonicalFingerprint(approval.operationFingerprint) ||
        !canonicalFingerprint(approval.targetFingerprint)) fail("RETRY_APPROVAL_SCOPE_MISMATCH");

    if (!["read_only", "idempotent_write"].includes(approval.actionClass)) fail("RETRY_ACTION_CLASS_INVALID");
    text(approval.idempotencyKey, 256, "RETRY_IDEMPOTENCY_KEY_INVALID");
    if (approval.actionClass === "read_only" && approval.idempotencyBasis !== "read_only") {
      fail("RETRY_IDEMPOTENCY_BASIS_INVALID");
    }
    if (approval.actionClass === "idempotent_write" &&
        !["provider_enforced_key", "unique_business_key"].includes(approval.idempotencyBasis)) {
      fail("RETRY_IDEMPOTENCY_BASIS_INVALID");
    }

    const decisionDigest = sha256(canonical(decision));
    if (!/^[a-f0-9]{64}$/.test(approval.recoveryDecisionDigest || "") ||
        approval.recoveryDecisionDigest !== decisionDigest ||
        approval.evidenceLedgerSequence !== decision.ledgerHead.sequence ||
        approval.evidenceLedgerHash !== decision.ledgerHead.hash) fail("RETRY_DECISION_BINDING_MISMATCH");

    const payload = {};
    for (const key of required) if (key !== "signature") payload[key] = approval[key];
    const signature = text(approval.signature, 256, "RETRY_APPROVAL_SIGNATURE_INVALID");
    if (!/^[A-Za-z0-9_-]+$/.test(signature)) fail("RETRY_APPROVAL_SIGNATURE_INVALID");
    const bytes = Buffer.from(signature, "base64url");
    if (bytes.length !== 64 || bytes.toString("base64url") !== signature ||
        !crypto.verify(null, Buffer.from(canonical(payload)), ownerPublicKey, bytes)) {
      fail("RETRY_APPROVAL_SIGNATURE_INVALID");
    }
    return { approval, decisionDigest };
  }

  function consume({ job, approval } = {}) {
    const checked = validateApproval(job, approval);
    fs.mkdirSync(path.dirname(ledgerPath), { recursive: true, mode: 0o700 });
    const release = acquireLock(lockDir, waitMs);
    try {
      const records = readLedger(ledgerPath);
      const entries = records.map(r => r.entry);
      if (entries.some(e => e.approvalId === approval.approvalId)) fail("RETRY_APPROVAL_REPLAY_DETECTED");
      if (entries.some(e => e.nonce === approval.nonce)) fail("RETRY_APPROVAL_NONCE_REPLAY_DETECTED");
      if (entries.some(e => e.idempotencyKey === approval.idempotencyKey)) fail("RETRY_IDEMPOTENCY_KEY_REUSED");
      const entry = {
        schema: SCHEMA,
        approvalId: approval.approvalId,
        nonce: approval.nonce,
        jobId: job.id,
        jobVersion: job.version,
        operationFingerprint: approval.operationFingerprint,
        targetFingerprint: approval.targetFingerprint,
        actionClass: approval.actionClass,
        idempotencyKey: approval.idempotencyKey,
        idempotencyBasis: approval.idempotencyBasis,
        recoveryDecisionDigest: checked.decisionDigest,
        evidenceLedgerSequence: approval.evidenceLedgerSequence,
        evidenceLedgerHash: approval.evidenceLedgerHash,
        ownerKeyId,
        issuedAt: approval.issuedAt,
        expiresAt: approval.expiresAt,
        consumedAt: new Date(Number(clock())).toISOString()
      };
      const previous = records.length ? records[records.length - 1].hash : "0".repeat(64);
      const body = { schema: LEDGER_SCHEMA, seq: records.length + 1, prevHash: previous, entry };
      const record = { ...body, hash: sha256(canonical(body)) };
      const line = canonical(record) + "\n";
      const flags = fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT |
        (fs.constants.O_NOFOLLOW || 0);
      const fd = fs.openSync(ledgerPath, flags, 0o600);
      try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size + Buffer.byteLength(line) > MAX_LEDGER_BYTES) fail("RETRY_PERMIT_LEDGER_LIMIT");
        if (Number(clock()) >= Date.parse(approval.expiresAt)) fail("RETRY_APPROVAL_EXPIRED_OR_OUTSIDE_WINDOW");
        const written = fs.writeSync(fd, line, null, "utf8");
        if (written !== Buffer.byteLength(line)) fail("RETRY_PERMIT_LEDGER_TORN_WRITE");
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      const dirFd = fs.openSync(path.dirname(ledgerPath), "r");
      try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
      return Object.freeze({
        schema: "samurai-x10-retry-permit-consumed/v1",
        permitId: approval.approvalId,
        jobId: job.id,
        operationFingerprint: approval.operationFingerprint,
        targetFingerprint: approval.targetFingerprint,
        actionClass: approval.actionClass,
        idempotencyKey: approval.idempotencyKey,
        ledgerSequence: record.seq,
        ledgerHash: record.hash,
        consumed: true,
        executionEnabled: false
      });
    } finally { release(); }
  }

  function inspect() {
    fs.mkdirSync(path.dirname(ledgerPath), { recursive: true, mode: 0o700 });
    const release = acquireLock(lockDir, waitMs);
    try {
      const records = readLedger(ledgerPath);
      return Object.freeze({
        ok: true,
        entries: records.length,
        headSequence: records.length,
        headHash: records.length ? records[records.length - 1].hash : "0".repeat(64)
      });
    } finally { release(); }
  }

  return Object.freeze({ consume, inspect });
}

module.exports = { createRetryAuthorizationGate, SCHEMA, LEDGER_SCHEMA };
