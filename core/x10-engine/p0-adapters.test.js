"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createEvidenceLedger } = require("./evidence");
const { createBrowserAdapter, normalizeHosts } = require("./browser-adapter");

test("evidence ledger appends verifiable hash-chained records", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x10-evidence-"));
  try {
    const ledger = createEvidenceLedger(path.join(dir, "evidence.jsonl"));
    const first = ledger.append({ taskId: "t1", type: "TASK_CREATED" });
    const second = ledger.append({ taskId: "t1", type: "STEP_STARTED" });
    assert.equal(first.sequence, 1);
    assert.equal(second.sequence, 2);
    assert.equal(ledger.verify().ok, true);
    assert.equal(ledger.read().length, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("evidence ledger detects record tampering and fails closed", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x10-evidence-tamper-"));
  try {
    const file = path.join(dir, "evidence.jsonl");
    const ledger = createEvidenceLedger(file);
    ledger.append({ type: "TASK_CREATED" });
    const row = JSON.parse(fs.readFileSync(file, "utf8"));
    row.entry.type = "ALTERED";
    fs.writeFileSync(file, JSON.stringify(row) + "\n");
    assert.equal(ledger.verify().ok, false);
    assert.throws(() => ledger.append({ type: "NEXT" }), /EVIDENCE_LEDGER_INTEGRITY_FAILURE/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("browser adapter refuses mutation actions and hosts outside owner allowlist", async () => {
  const adapter = createBrowserAdapter({
    apiKey: "test-key",
    allowedHosts: ["example.com"],
    fetch: async () => { throw new Error("must_not_call_network"); }
  });
  await assert.rejects(adapter.run({
    url: "https://example.com",
    steps: [{ action: "click", target: "button" }]
  }), /BROWSER_MUTATION_ACTION_BLOCKED/);
  await assert.rejects(adapter.run({
    url: "https://evil.example",
    steps: [{ action: "read", target: "h1" }]
  }), /BROWSER_URL_OUTSIDE_OWNER_ALLOWLIST/);
});

test("browser adapter refuses non-loopback agent endpoint and wildcard hosts", () => {
  assert.throws(() => createBrowserAdapter({
    apiKey: "test-key", allowedHosts: ["example.com"], baseUrl: "https://agent.example"
  }), /BROWSER_AGENT_MUST_BE_LOOPBACK/);
  assert.throws(() => normalizeHosts(["*.example.com"]), /BROWSER_ALLOWED_HOST_INVALID/);
});


test("evidence ledger rejects invalid sequence numbers even when hash is recomputed", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x10-evidence-sequence-"));
  try {
    const file = path.join(dir, "evidence.jsonl");
    const ledger = createEvidenceLedger(file);
    ledger.append({ type: "TASK_CREATED" });
    const row = JSON.parse(fs.readFileSync(file, "utf8"));
    const { hash, ...body } = row;
    body.sequence = 7;
    const crypto = require("node:crypto");
    const recomputed = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
    fs.writeFileSync(file, JSON.stringify({ ...body, hash: recomputed }) + "\\n");
    assert.deepEqual(ledger.verify(), {
      ok: false, reason: "RECORD_SEQUENCE_INVALID", records: 1
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("evidence ledger waits briefly for a writer and fails closed on a stale lock", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x10-evidence-lock-"));
  try {
    const file = path.join(dir, "evidence.jsonl");
    const ledger = createEvidenceLedger(file, { lockWaitMs: 20 });
    fs.mkdirSync(file + ".lock");
    assert.throws(() => ledger.append({ type: "SHOULD_NOT_APPEND" }), /EVIDENCE_LEDGER_LOCK_TIMEOUT/);
    assert.equal(fs.existsSync(file), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});


test("browser adapter cancels an accepted worker job when task signal aborts", async () => {
  let deleteCalled = false;
  const adapter = createBrowserAdapter({
    apiKey: "test-key",
    allowedHosts: ["example.com"],
    pollMs: 100,
    fetch: async (url, init = {}) => {
      if (init.method === "POST") return { ok: true, json: async () => ({ job: { id: "job-1" } }) };
      if (init.method === "DELETE") {
        deleteCalled = true;
        return { ok: true, json: async () => ({ job: { id: "job-1", status: "cancelling" } }) };
      }
      return new Promise((resolve, reject) => {
        const abort = () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        if (init.signal.aborted) abort();
        else init.signal.addEventListener("abort", abort, { once: true });
      });
    }
  });
  const controller = new AbortController();
  const pending = adapter.run({
    url: "https://example.com",
    steps: [{ action: "read", target: "body" }]
  }, { signal: controller.signal });
  await new Promise(resolve => setTimeout(resolve, 10));
  controller.abort();
  await assert.rejects(pending, /BROWSER_AGENT_OUTCOME_UNKNOWN/);
  assert.equal(deleteCalled, true);
});
