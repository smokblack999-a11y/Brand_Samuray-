"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createJobStore } = require("../src/job-store");

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-job-store-"));
  return { dir, file: path.join(dir, "jobs.json"), close() { fs.rmSync(dir, { recursive: true, force: true }); } };
}

test("persists jobs across store instances and reloads fresh state", (t) => {
  const f = fixture(); t.after(() => f.close());
  createJobStore(f.file).create({ id: "job-1", status: "queued", result: null });
  assert.equal(createJobStore(f.file).get("job-1").status, "queued");
});

test("recovers pre-dispatch jobs separately and quarantines any possibly dispatched job", (t) => {
  const f = fixture(); t.after(() => f.close());
  const store = createJobStore(f.file);
  store.create({ id: "queued", status: "queued", result: null });
  store.create({ id: "pre-dispatch", status: "running", result: null });
  store.create({ id: "dispatched", status: "running", result: null });
  store.create({ id: "legacy-running", status: "running", result: null });
  store.create({ id: "done", status: "completed", result: { ok: true } });
  const journal = {
    ok: true,
    jobs: {
      "pre-dispatch": { attemptStarted: true, dispatchCount: 0, resultCount: 0 },
      dispatched: { attemptStarted: true, dispatchCount: 1, resultCount: 1 }
    }
  };
  assert.deepEqual(createJobStore(f.file).recoverInterrupted(journal).sort(),
    ["dispatched", "legacy-running", "pre-dispatch", "queued"]);
  assert.equal(store.get("queued").status, "interrupted_before_attempt");
  assert.equal(store.get("queued").result.externalEffect, "not_dispatched");
  assert.equal(store.get("pre-dispatch").status, "interrupted_before_dispatch");
  assert.equal(store.get("pre-dispatch").result.externalEffect, "not_dispatched");
  assert.equal(store.get("dispatched").status, "outcome_unknown");
  assert.equal(store.get("dispatched").result.automaticRetry, false);
  assert.equal(store.get("legacy-running").status, "outcome_unknown");
  assert.equal(store.get("done").status, "completed");
});

test("rejects an unverified journal recovery snapshot", (t) => {
  const f = fixture(); t.after(() => f.close());
  const store = createJobStore(f.file);
  store.create({ id: "x", status: "running" });
  assert.throws(() => store.recoverInterrupted({ ok: false, jobs: {} }),
    { code: "JOB_RECOVERY_JOURNAL_INVALID" });
  assert.equal(store.get("x").status, "running");
});

test("fails closed on corrupt store without overwriting it", (t) => {
  const f = fixture(); t.after(() => f.close());
  fs.writeFileSync(f.file, "{broken");
  assert.throws(() => createJobStore(f.file).get("x"), { code: "JOB_STORE_CORRUPT" });
  assert.equal(fs.readFileSync(f.file, "utf8"), "{broken");
});

test("returns defensive copies, increments versions and rejects stale writes", (t) => {
  const f = fixture(); t.after(() => f.close());
  const store = createJobStore(f.file);
  const created = store.create({ id: "x", status: "queued" });
  const copy = store.get("x"); copy.status = "completed";
  assert.equal(store.get("x").status, "queued");
  const updated = store.update({ ...created, status: "running" });
  assert.equal(updated.version, 2);
  assert.throws(() => store.update({ ...created, status: "completed" }), { code: "JOB_VERSION_CONFLICT" });
  assert.throws(() => store.create({ id: "x", status: "queued" }), { code: "JOB_ID_INVALID_OR_DUPLICATE" });
});

test("migrates v1 snapshots on the next write", (t) => {
  const f = fixture(); t.after(() => f.close());
  fs.writeFileSync(f.file, JSON.stringify({ schema: "samurai-computer-agent-jobs/v1", jobs: [{ id: "legacy", status: "completed" }] }));
  const store = createJobStore(f.file);
  assert.equal(store.get("legacy").version, 1);
  store.create({ id: "new", status: "queued" });
  const disk = JSON.parse(fs.readFileSync(f.file, "utf8"));
  assert.equal(disk.schema, "samurai-computer-agent-jobs/v2");
  assert.equal(disk.jobs[0].id, "legacy");
});

test("serializes concurrent writers in separate Node.js processes without lost updates", async (t) => {
  const f = fixture(); t.after(() => f.close());
  const modulePath = path.resolve(__dirname, "../src/job-store.js");
  const workers = 8;
  const script = `
    const { createJobStore } = require(process.argv[1]);
    const store = createJobStore(process.argv[2], { lockWaitMs: 15000 });
    store.create({ id: process.argv[3], status: "queued" });
  `;
  const children = Array.from({ length: workers }, (_, i) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-e", script, modulePath, f.file, "worker-" + i], { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("exit", code => code === 0 ? resolve() : reject(new Error("worker failed: " + code + " " + stderr)));
  }));
  await Promise.all(children);
  const store = createJobStore(f.file);
  assert.equal(store.list(100).length, workers);
  assert.equal(store.health().revision, workers);
});


test("fails closed when an abandoned lock is present", (t) => {
  const f = fixture(); t.after(() => f.close());
  fs.mkdirSync(f.file + ".lock");
  assert.throws(
    () => createJobStore(f.file, { lockWaitMs: 100 }).create({ id: "blocked", status: "queued" }),
    { code: "JOB_STORE_LOCK_TIMEOUT" }
  );
  assert.equal(fs.existsSync(f.file), false);
  assert.equal(fs.existsSync(f.file + ".lock"), true);
});

test("admits an immutable recovery fingerprint and binds it before running", (t) => {
  const f = fixture(); t.after(() => f.close());
  const store = createJobStore(f.file);
  const admissionContext = {
    schema: "samurai-x10-recovery-admission/v1",
    admittedAt: "2026-12-23T12:00:00.000Z",
    operationFingerprint: "sha256:" + "1".repeat(64),
    targetFingerprint: "sha256:" + "2".repeat(64)
  };
  const queued = store.create({ id: "bound", status: "queued", admissionContext });
  const recoveryContext = {
    schema: "samurai-x10-recovery-attempt/v1",
    admittedAt: admissionContext.admittedAt,
    attemptedAt: "2026-12-23T12:00:01.000Z",
    operationFingerprint: admissionContext.operationFingerprint,
    targetFingerprint: admissionContext.targetFingerprint
  };
  const running = store.update({ ...queued, status: "running", recoveryContext });
  assert.equal(running.recoveryContext.operationFingerprint, admissionContext.operationFingerprint);
  assert.throws(() => store.update({
    ...running,
    recoveryContext: { ...recoveryContext, operationFingerprint: "sha256:" + "3".repeat(64) }
  }), { code: "JOB_RECOVERY_CONTEXT_IMMUTABLE" });
  assert.throws(() => store.update({
    ...running,
    admissionContext: { ...admissionContext, targetFingerprint: "sha256:" + "4".repeat(64) }
  }), { code: "JOB_ADMISSION_CONTEXT_IMMUTABLE" });
});

test("rejects post-admission context injection and mismatched attempt fingerprints", (t) => {
  const f = fixture(); t.after(() => f.close());
  const store = createJobStore(f.file);
  const queued = store.create({ id: "unbound", status: "queued" });
  assert.throws(() => store.update({
    ...queued,
    status: "running",
    admissionContext: {
      schema: "samurai-x10-recovery-admission/v1",
      admittedAt: "2026-12-23T12:00:00.000Z",
      operationFingerprint: "sha256:" + "1".repeat(64),
      targetFingerprint: "sha256:" + "2".repeat(64)
    }
  }), { code: "JOB_ADMISSION_CONTEXT_CANNOT_BE_ADDED_AFTER_ADMISSION" });

  const admissionContext = {
    schema: "samurai-x10-recovery-admission/v1",
    admittedAt: "2026-12-23T12:00:00.000Z",
    operationFingerprint: "sha256:" + "1".repeat(64),
    targetFingerprint: "sha256:" + "2".repeat(64)
  };
  const admitted = store.create({ id: "mismatch", status: "queued", admissionContext });
  assert.throws(() => store.update({
    ...admitted,
    status: "running",
    recoveryContext: {
      schema: "samurai-x10-recovery-attempt/v1",
      admittedAt: admissionContext.admittedAt,
      attemptedAt: "2026-12-23T12:00:01.000Z",
      operationFingerprint: "sha256:" + "3".repeat(64),
      targetFingerprint: admissionContext.targetFingerprint
    }
  }), { code: "JOB_RECOVERY_CONTEXT_INVALID" });
});

test("rejects recovery context supplied at initial job creation", (t) => {
  const f = fixture(); t.after(() => f.close());
  const store = createJobStore(f.file);
  assert.throws(() => store.create({
    id: "forged-attempt",
    status: "queued",
    recoveryContext: {
      schema: "samurai-x10-recovery-attempt/v1",
      admittedAt: "2026-12-23T12:00:00.000Z",
      attemptedAt: "2026-12-23T12:00:01.000Z",
      operationFingerprint: "sha256:" + "1".repeat(64),
      targetFingerprint: "sha256:" + "2".repeat(64)
    }
  }), { code: "JOB_RECOVERY_CONTEXT_MUST_BE_CREATED_AT_START" });
});
