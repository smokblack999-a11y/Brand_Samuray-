"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const MAX_BYTES = 20 * 1024 * 1024;

function createEvidenceLedger(filePath) {
  const file = path.resolve(filePath);
  const lockDir = file + ".lock";

  function withLock(fn) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    let acquired = false;
    try {
      fs.mkdirSync(lockDir, { mode: 0o700 });
      acquired = true;
      return fn();
    } catch (error) {
      if (error.code === "EEXIST") {
        const blocked = new Error("EVIDENCE_LEDGER_LOCKED");
        blocked.code = "EVIDENCE_LEDGER_LOCKED";
        throw blocked;
      }
      throw error;
    } finally {
      if (acquired) {
        try { fs.rmSync(lockDir, { recursive: true, force: true }); } catch {}
      }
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
    for (const record of records) {
      const { hash, ...body } = record;
      if (body.previousHash !== previousHash) return { ok: false, reason: "CHAIN_LINK_MISMATCH", records: records.length };
      const expected = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
      if (hash !== expected) return { ok: false, reason: "RECORD_HASH_MISMATCH", records: records.length };
      previousHash = hash;
    }
    return { ok: true, records: records.length, head: previousHash };
  }

  function append(entry) {
    return withLock(() => {
      const current = verify();
      if (!current.ok) {
        const error = new Error("EVIDENCE_LEDGER_INTEGRITY_FAILURE");
        error.code = "EVIDENCE_LEDGER_INTEGRITY_FAILURE";
        throw error;
      }
      const body = {
        schema: "samurai-x10-evidence/v1",
        sequence: current.records + 1,
        recordedAt: new Date().toISOString(),
        previousHash: current.head,
        entry: entry && typeof entry === "object" ? entry : { value: String(entry) }
      };
      const hash = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
      const line = JSON.stringify({ ...body, hash }) + "\n";
      const fd = fs.openSync(file, "a", 0o600);
      try {
        fs.writeSync(fd, line, null, "utf8");
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      return { sequence: body.sequence, hash };
    });
  }

  return { append, verify, read: readRecords, file };
}

module.exports = { createEvidenceLedger };
