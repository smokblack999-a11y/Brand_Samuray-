"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createSqliteStore, hashAuditEvent, hashPayload } = require("./sqlite-store");
const { normalizeEvidence } = require("./index");

function candidate(name, price = 12.5) {
  return {
    title: "Offer " + name,
    sourceUrl: "https://supplier.example/" + encodeURIComponent(name),
    selectedText: "Fasteners " + name + " price " + price + " USD",
    offer: { supplier: "Example Supplier", product: "Fasteners", price, currency: "USD" }
  };
}

function temporaryDatabase(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-wi-sqlite-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "evidence.sqlite");
}

function runChild(script, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-e", script, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("exit", code => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error("Child exited " + code + ": " + (stderr || stdout)));
    });
  });
}

test("SQLite batch commits once, deduplicates and preserves evidence across reopen", t => {
  const filePath = temporaryDatabase(t);
  let store = createSqliteStore({ filePath, maxRecords: 20 });
  const first = store.addMany([candidate("one"), candidate("two")]);
  assert.deepEqual(first.map(item => item.duplicate), [false, false]);
  assert.equal(store.count(), 2);
  const repeated = store.addMany([candidate("one"), candidate("three"), candidate("three")]);
  assert.deepEqual(repeated.map(item => item.duplicate), [true, false, true]);
  assert.equal(store.count(), 3);
  assert.equal(store.list(10).length, 3);
  assert.equal(store.getById(first[0].record.id).evidenceHash, first[0].record.evidenceHash);
  assert.equal(store.verifyAuditChain().valid, true);
  assert.equal(store.listAudit(20).length, 3);
  store.close();
  store = createSqliteStore({ filePath, maxRecords: 20 });
  assert.equal(store.count(), 3);
  assert.equal(store.verifyAuditChain().eventCount, 3);
  store.close();
});

test("a failed write rolls back the full evidence batch and its audit events", t => {
  const filePath = temporaryDatabase(t);
  const store = createSqliteStore({ filePath, maxRecords: 20 });
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(filePath);
  db.exec("CREATE TRIGGER force_second_insert_failure " +
    "BEFORE INSERT ON evidence_records " +
    "WHEN NEW.payload_json LIKE '%Offer fail%' " +
    "BEGIN SELECT RAISE(ABORT, 'injected write failure'); END;");
  assert.throws(() => store.addMany([candidate("valid-first"), candidate("fail-second")]), /injected write failure/);
  assert.equal(store.count(), 0);
  assert.equal(store.listAudit(20).length, 0);
  assert.equal(store.verifyAuditChain().valid, true);
  db.close();
  store.close();
});

test("concurrent Node processes serialize writes without losing evidence or audit links", async t => {
  const filePath = temporaryDatabase(t);
  const setup = createSqliteStore({ filePath, maxRecords: 50 });
  setup.close();
  const modulePath = path.join(__dirname, "sqlite-store.js");
  const childScript = [
    "const { createSqliteStore } = require(process.argv[1]);",
    "const store = createSqliteStore({ filePath: process.argv[2], maxRecords: 50, busyTimeoutMs: 15000 });",
    "const name = process.argv[3];",
    "store.add({ title: 'Concurrent ' + name, sourceUrl: 'https://supplier.example/' + name, selectedText: 'Concurrent evidence ' + name });",
    "store.close();"
  ].join("\n");
  await Promise.all(Array.from({ length: 6 }, (_, index) =>
    runChild(childScript, [modulePath, filePath, "worker-" + index])
  ));
  const verify = createSqliteStore({ filePath, maxRecords: 50 });
  assert.equal(verify.count(), 6);
  const audit = verify.verifyAuditChain();
  assert.equal(audit.valid, true);
  assert.equal(audit.eventCount, 6);
  verify.close();
});

test("audit rows are append-only and tampering is detected on verification and reopen", t => {
  const filePath = temporaryDatabase(t);
  const store = createSqliteStore({ filePath });
  store.add(candidate("tamper-check"));
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(filePath);
  assert.throws(() => db.exec("UPDATE audit_events SET action = 'tampered' WHERE seq = 1"), /AUDIT_APPEND_ONLY/);
  db.exec("DROP TRIGGER evidence_audit_no_update");
  db.exec("UPDATE audit_events SET action = 'tampered' WHERE seq = 1");
  db.close();
  assert.equal(store.verifyAuditChain().valid, false);
  store.close();
  assert.throws(() => createSqliteStore({ filePath }), { code: "AUDIT_CHAIN_INVALID" });
});

test("store enforces bounded batches and refuses silent retention truncation", t => {
  const filePath = temporaryDatabase(t);
  const store = createSqliteStore({ filePath, maxRecords: 2 });
  assert.throws(() => store.addMany(Array.from({ length: 101 }, (_, i) => candidate(String(i)))), { code: "BATCH_LIMIT_EXCEEDED" });
  store.addMany([candidate("capacity-a"), candidate("capacity-b")]);
  assert.throws(() => store.add(candidate("capacity-c")), { code: "STORE_CAPACITY_EXCEEDED" });
  assert.equal(store.count(), 2);
  store.close();
});

test("store refuses symlink database paths", t => {
  const filePath = temporaryDatabase(t);
  const initialized = createSqliteStore({ filePath });
  initialized.close();
  const symlinkPath = filePath + ".symlink";
  fs.symlinkSync(filePath, symlinkPath);
  assert.throws(() => createSqliteStore({ filePath: symlinkPath }), { code: "INVALID_STORE_PATH" });
});

test("audit verification detects a removed sequence even after an operator bypasses triggers", t => {
  const filePath = temporaryDatabase(t);
  const store = createSqliteStore({ filePath });
  store.addMany([candidate("sequence-one"), candidate("sequence-two")]);
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(filePath);
  db.exec("DROP TRIGGER evidence_audit_no_delete");
  db.exec("DELETE FROM audit_events WHERE seq = 1");
  db.close();
  assert.equal(store.verifyAuditChain().valid, false);
  store.close();
  assert.throws(() => createSqliteStore({ filePath }), { code: "AUDIT_CHAIN_INVALID" });
});


test("evidence payload rows are immutable and payload tampering breaks audit verification", t => {
  const filePath = temporaryDatabase(t);
  const store = createSqliteStore({ filePath });
  store.add(candidate("payload-integrity"));
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(filePath);
  assert.throws(
    () => db.exec("UPDATE evidence_records SET payload_json = '{}' WHERE id IS NOT NULL"),
    /EVIDENCE_IMMUTABLE/
  );
  assert.throws(
    () => db.exec("DELETE FROM evidence_records"),
    /EVIDENCE_IMMUTABLE/
  );
  db.exec("DROP TRIGGER evidence_records_no_update");
  db.exec("UPDATE evidence_records SET payload_json = replace(payload_json, 'payload-integrity', 'tampered')");
  db.close();
  assert.equal(store.verifyAuditChain().valid, false);
  store.close();
  assert.throws(() => createSqliteStore({ filePath }), { code: "AUDIT_CHAIN_INVALID" });
});

test("schema v1 migrates only after validating its legacy audit chain", t => {
  const filePath = temporaryDatabase(t);
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(filePath);
  db.exec(\`
    CREATE TABLE evidence_records (
      id TEXT PRIMARY KEY NOT NULL,
      evidence_hash TEXT NOT NULL UNIQUE,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE audit_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      evidence_id TEXT NOT NULL,
      evidence_hash TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      previous_hash TEXT NOT NULL,
      event_hash TEXT NOT NULL UNIQUE
    );
    CREATE TRIGGER evidence_audit_no_update BEFORE UPDATE ON audit_events
      BEGIN SELECT RAISE(ABORT, 'AUDIT_APPEND_ONLY'); END;
    CREATE TRIGGER evidence_audit_no_delete BEFORE DELETE ON audit_events
      BEGIN SELECT RAISE(ABORT, 'AUDIT_APPEND_ONLY'); END;
    PRAGMA user_version = 1;
  \`);
  const record = normalizeEvidence(candidate("legacy-v1"));
  const payloadJson = JSON.stringify(record);
  const occurredAt = new Date().toISOString();
  const previousHash = "0".repeat(64);
  const event = {
    seq: 1,
    action: "evidence.created",
    evidenceId: record.id,
    evidenceHash: record.evidenceHash,
    occurredAt,
    previousHash
  };
  const eventHash = hashAuditEvent(event);
  db.prepare("INSERT INTO evidence_records(id, evidence_hash, payload_json, created_at) VALUES (?, ?, ?, ?)")
    .run(record.id, record.evidenceHash, payloadJson, occurredAt);
  db.prepare(\`INSERT INTO audit_events(action, evidence_id, evidence_hash, occurred_at, previous_hash, event_hash)
    VALUES (?, ?, ?, ?, ?, ?)\`)
    .run(event.action, event.evidenceId, event.evidenceHash, occurredAt, previousHash, eventHash);
  db.close();

  const migrated = createSqliteStore({ filePath });
  assert.equal(migrated.count(), 1);
  assert.equal(migrated.verifyAuditChain().valid, true);
  assert.equal(migrated.listAudit(10)[0].payloadHash, hashPayload(payloadJson));
  migrated.close();
});

test("schema v1 with a broken legacy audit chain is not migrated", t => {
  const filePath = temporaryDatabase(t);
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(filePath);
  db.exec(\`
    CREATE TABLE evidence_records (
      id TEXT PRIMARY KEY NOT NULL,
      evidence_hash TEXT NOT NULL UNIQUE,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE audit_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      evidence_id TEXT NOT NULL,
      evidence_hash TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      previous_hash TEXT NOT NULL,
      event_hash TEXT NOT NULL UNIQUE
    );
    PRAGMA user_version = 1;
  \`);
  const record = normalizeEvidence(candidate("broken-legacy"));
  const occurredAt = new Date().toISOString();
  db.prepare("INSERT INTO evidence_records(id, evidence_hash, payload_json, created_at) VALUES (?, ?, ?, ?)")
    .run(record.id, record.evidenceHash, JSON.stringify(record), occurredAt);
  db.prepare(\`INSERT INTO audit_events(action, evidence_id, evidence_hash, occurred_at, previous_hash, event_hash)
    VALUES (?, ?, ?, ?, ?, ?)\`)
    .run("evidence.created", record.id, record.evidenceHash, occurredAt, "0".repeat(64), "f".repeat(64));
  db.close();
  assert.throws(() => createSqliteStore({ filePath }), { code: "AUDIT_CHAIN_INVALID" });
  const verify = new DatabaseSync(filePath);
  assert.equal(Number(verify.prepare("PRAGMA user_version").get().user_version), 1);
  verify.close();
});
