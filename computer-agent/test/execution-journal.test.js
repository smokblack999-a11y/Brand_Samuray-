"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createExecutionJournal } = require("../src/execution-journal");

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x11-journal-"));
  return { dir, file: path.join(dir, "events.jsonl"), close() { fs.rmSync(dir, { recursive: true, force: true }); } };
}

test("appends a durable ordered hash chain and verifies it across instances", (t) => {
  const f = fixture(); t.after(() => f.close());
  const journal = createExecutionJournal(f.file);
  const first = journal.append({ jobId: "job-1", type: "JOB_ADMITTED", details: { mode: "read-only" } });
  const second = createExecutionJournal(f.file).append({ jobId: "job-1", type: "DISPATCH_INTENT_RECORDED", details: { operationId: "op-1", action: "navigate" } });
  assert.equal(first.sequence, 1);
  assert.equal(second.sequence, 2);
  assert.equal(journal.verify().ok, true);
  const third = journal.append({ jobId: "job-1", type: "ACTION_RESULT_RECORDED", details: { operationId: "op-1", action: "navigate" } });
  assert.equal(third.sequence, 3);
  assert.deepEqual(journal.verify().unresolvedIntents, []);
  assert.equal(journal.read().length, 3);
});

test("detects modified journal records and refuses further append", (t) => {
  const f = fixture(); t.after(() => f.close());
  const journal = createExecutionJournal(f.file);
  journal.append({ jobId: "job-2", type: "JOB_ADMITTED" });
  const record = JSON.parse(fs.readFileSync(f.file, "utf8"));
  record.details = { forged: true };
  fs.writeFileSync(f.file, JSON.stringify(record) + "\n");
  assert.equal(journal.verify().ok, false);
  assert.throws(() => journal.append({ jobId: "job-2", type: "DISPATCH_INTENT_RECORDED", details: { operationId: "op-tamper" } }),
    { code: "X11_JOURNAL_INTEGRITY_FAILURE" });
});

test("fails closed on malformed JSON and abandoned lock", (t) => {
  const f = fixture(); t.after(() => f.close());
  fs.writeFileSync(f.file, "{broken\n");
  assert.throws(() => createExecutionJournal(f.file).append({ jobId: "x", type: "JOB_ADMITTED" }),
    { code: "X11_JOURNAL_CORRUPT" });
  fs.rmSync(f.file);
  fs.mkdirSync(f.file + ".lock");
  assert.throws(() => createExecutionJournal(f.file, { lockWaitMs: 100 }).append({ jobId: "x", type: "JOB_ADMITTED" }),
    { code: "X11_JOURNAL_LOCK_TIMEOUT" });
});

test("reports unresolved dispatch and per-job recovery facts from a stable snapshot", (t) => {
  const f = fixture(); t.after(() => f.close());
  const journal = createExecutionJournal(f.file);
  journal.append({ jobId: "job-pre", type: "ATTEMPT_STARTED" });
  journal.append({ jobId: "job-pending", type: "ATTEMPT_STARTED" });
  journal.append({ jobId: "job-pending", type: "DISPATCH_INTENT_RECORDED", details: { operationId: "op-pending", action: "click" } });
  const result = journal.recoverySnapshot();
  assert.equal(result.ok, true);
  assert.deepEqual(result.unresolvedIntents, [{ jobId: "job-pending", operationId: "op-pending", action: "click", sequence: 3 }]);
  assert.deepEqual(result.jobs["job-pre"], { attemptStarted: true, dispatchCount: 0, resultCount: 0 });
  assert.deepEqual(result.jobs["job-pending"], { attemptStarted: true, dispatchCount: 1, resultCount: 0 });
});

test("rejects an action result without a preceding matching intent", (t) => {
  const f = fixture(); t.after(() => f.close());
  const journal = createExecutionJournal(f.file);
  assert.throws(() => journal.append({ jobId: "job-orphan", type: "ACTION_RESULT_RECORDED", details: { operationId: "missing" } }),
    { code: "X11_JOURNAL_RESULT_WITHOUT_INTENT" });
});

test("rejects oversized or malformed events", (t) => {
  const f = fixture(); t.after(() => f.close());
  const journal = createExecutionJournal(f.file);
  assert.throws(() => journal.append({ jobId: "", type: "JOB_ADMITTED" }), { code: "X11_JOURNAL_JOB_ID_INVALID" });
  assert.throws(() => journal.append({ jobId: "x", type: "bad event" }), { code: "X11_JOURNAL_EVENT_TYPE_INVALID" });
  assert.throws(() => journal.append({ jobId: "x", type: "JOB_ADMITTED", details: { payload: "x".repeat(9000) } }),
    { code: "X11_JOURNAL_EVENT_TOO_LARGE" });
});


test("accepts a preallocated event identity once and returns its durable hash binding", (t) => {
  const f = fixture(); t.after(() => f.close());
  const journal = createExecutionJournal(f.file);
  const first = journal.append({
    jobId: "job-bound",
    type: "DISPATCH_INTENT_RECORDED",
    eventId: "preallocated-dispatch-event",
    details: { operationId: "op-bound", action: "navigate" }
  });
  assert.equal(first.eventId, "preallocated-dispatch-event");
  assert.equal(first.sequence, 1);
  assert.match(first.hash, /^[a-f0-9]{64}$/);
  assert.throws(() => journal.append({
    jobId: "job-bound",
    type: "ATTEMPT_STARTED",
    eventId: "preallocated-dispatch-event"
  }), { code: "X11_JOURNAL_EVENT_ID_DUPLICATE" });
  assert.equal(journal.verify().ok, true);
});
