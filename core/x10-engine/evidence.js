"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const MAX_BYTES = 20 * 1024 * 1024;
const LOCK_WAIT_MS = 3000;
const LOCK_POLL_MS = 15;

function readKey(value, parser) {
  if (!value) return null;
  const normalized = String(value).replace(/\\n/g, "\n");
  return parser(normalized);
}

function createEvidenceLedger(filePath, options = {}) {
  const file = path.resolve(filePath);
  const lockDir = file + ".lock";
  const lockWaitMs = Math.max(10, Math.min(Number(options.lockWaitMs) || LOCK_WAIT_MS, 15000));
  const privateKey = readKey(options.privateKey || process.env.X10_EVIDENCE_PRIVATE_KEY, crypto.createPrivateKey);
  const configuredPublicKey = readKey(options.publicKey || process.env.X10_EVIDENCE_PUBLIC_KEY, crypto.createPublicKey);
  const derivedPublicKey = privateKey ? crypto.createPublicKey(privateKey) : null;
  const fingerprint = (key) => key
    ? crypto.createHash("sha256").update(key.export({ type: "spki", format: "der" })).digest("hex").slice(0, 24)
    : null;
  if (configuredPublicKey && derivedPublicKey &&
      fingerprint(configuredPublicKey) !== fingerprint(derivedPublicKey)) {
    throw Object.assign(new Error("EVIDENCE_SIGNING_KEY_MISMATCH"), { code: "EVIDENCE_SIGNING_KEY_MISMATCH" });
  }
  const publicKey = configuredPublicKey || derivedPublicKey;
  const requireSignature = options.requireSignature === true ||
    String(process.env.X10_EVIDENCE_REQUIRE_SIGNATURE || "").toLowerCase() === "true";
  // A verifier needs only the pinned public key. The private key is required
  // only when appending a new signed record.
  const publicKeyFingerprint = publicKey
    ? crypto.createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("hex").slice(0, 24)
    : null;

  function withLock(fn) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const started = Date.now();
    let acquired = false;
    while (!acquired) {
      let created = false;
      try {
        fs.mkdirSync(lockDir, { mode: 0o700 });
        created = true;
        fs.writeFileSync(path.join(lockDir, "owner.json"), JSON.stringify({
          pid: process.pid,
          acquiredAt: new Date().toISOString()
        }), { mode: 0o600, flag: "wx" });
        acquired = true;
      } catch (error) {
        if (created) {
          try { fs.rmSync(lockDir, { recursive: true, force: true }); } catch {}
        }
        if (error.code !== "EEXIST" && error.code !== "ENOTEMPTY") throw error;
        if (Date.now() - started >= lockWaitMs) {
          const blocked = new Error("EVIDENCE_LEDGER_LOCK_TIMEOUT");
          blocked.code = "EVIDENCE_LEDGER_LOCK_TIMEOUT";
          throw blocked;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_POLL_MS);
      }
    }
    try {
      return fn();
    } finally {
      try { fs.rmSync(lockDir, { recursive: true, force: true }); } catch {}
    }
  }

  function readRecords() {
    if (!fs.existsSync(file)) return [];
    const stat = fs.statSync(file);
    if (stat.size > MAX_BYTES) {
      const error = new Error("EVIDENCE_LEDGER_TOO_LARGE");
      error.code = "EVIDENCE_LEDGER_TOO_LARGE";
      throw error;
    }
    const raw = fs.readFileSync(file, "utf8");
    if (!raw) return [];
    return raw.split("\n").filter(Boolean).map((line) => {
      try { return JSON.parse(line); }
      catch {
        const error = new Error("EVIDENCE_LEDGER_CORRUPT");
        error.code = "EVIDENCE_LEDGER_CORRUPT";
        throw error;
      }
    });
  }

  function verify() {
    const records = readRecords();
    let previousHash = "GENESIS";
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];
      const { hash, signature, keyId, ...body } = record;
      if (body.schema !== "samurai-x10-evidence/v1" || body.sequence !== index + 1) {
        return { ok: false, reason: "RECORD_SEQUENCE_INVALID", records: records.length };
      }
      if (body.previousHash !== previousHash) return { ok: false, reason: "CHAIN_LINK_MISMATCH", records: records.length };
      const expected = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
      if (hash !== expected) return { ok: false, reason: "RECORD_HASH_MISMATCH", records: records.length };
      if (requireSignature && !signature) {
        return { ok: false, reason: "RECORD_SIGNATURE_MISSING", records: records.length };
      }
      if (signature) {
        if (!publicKey) return { ok: false, reason: "SIGNING_PUBLIC_KEY_UNAVAILABLE", records: records.length };
        if (keyId !== publicKeyFingerprint) return { ok: false, reason: "SIGNING_KEY_ID_MISMATCH", records: records.length };
        let valid = false;
        try {
          valid = crypto.verify(null, Buffer.from(hash, "hex"), publicKey, Buffer.from(signature, "base64"));
        } catch {}
        if (!valid) return { ok: false, reason: "RECORD_SIGNATURE_INVALID", records: records.length };
      }
      previousHash = hash;
    }
    return {
      ok: true,
      records: records.length,
      head: previousHash,
      signed: records.length > 0 && records.every(record => Boolean(record.signature)),
      keyId: publicKeyFingerprint
    };
  }

  function append(entry) {
    return withLock(() => {
      const current = verify();
      if (!current.ok) {
        const error = new Error("EVIDENCE_LEDGER_INTEGRITY_FAILURE");
        error.code = "EVIDENCE_LEDGER_INTEGRITY_FAILURE";
        throw error;
      }
      if (requireSignature && !privateKey) {
        throw Object.assign(new Error("EVIDENCE_SIGNING_PRIVATE_KEY_REQUIRED"), { code: "EVIDENCE_SIGNING_PRIVATE_KEY_REQUIRED" });
      }
      const body = {
        schema: "samurai-x10-evidence/v1",
        sequence: current.records + 1,
        recordedAt: new Date().toISOString(),
        previousHash: current.head,
        entry: entry && typeof entry === "object" ? entry : { value: String(entry) }
      };
      const hash = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
      const record = { ...body, hash };
      if (privateKey) {
        record.signature = crypto.sign(null, Buffer.from(hash, "hex"), privateKey).toString("base64");
        record.keyId = publicKeyFingerprint;
      }
      const line = JSON.stringify(record) + "\n";
      const fd = fs.openSync(file, "a", 0o600);
      try {
        fs.writeSync(fd, line, null, "utf8");
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      return { sequence: body.sequence, hash, signed: Boolean(record.signature), keyId: record.keyId || null };
    });
  }

  return { append, verify, read: readRecords, file };
}

module.exports = { createEvidenceLedger };
