"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createGithubReliabilityStore } = require("./github-reliability-store");

function tempStore(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-ghri-"));
  return { dir, store: createGithubReliabilityStore({ dataDir: dir, ...options }) };
}
function snapshot(status, generatedAt) {
  return {
    status, generatedAt,
    sources: { uptimeProject: { status }, githubStatus: { status: "operational" } }
  };
}

test("opens, updates, escalates and recovers an incident", () => {
  const { dir, store } = tempStore();
  try {
    const a = store.record(snapshot("degraded", "2026-12-08T00:00:00.000Z"));
    assert.equal(a.recorded, true);
    assert.equal(a.active.status, "degraded");
    const b = store.record(snapshot("degraded", "2026-12-08T00:05:00.000Z"));
    assert.equal(b.active.observations, 2);
    const c = store.record(snapshot("outage", "2026-12-08T00:10:00.000Z"));
    assert.equal(c.active.status, "outage");
    const d = store.record(snapshot("degraded", "2026-12-08T00:15:00.000Z"));
    assert.equal(d.active.status, "outage");
    const e = store.record(snapshot("operational", "2026-12-08T00:20:00.000Z"));
    assert.equal(e.active, null);
    assert.equal(e.incidents[0].recoveredAt, "2026-12-08T00:20:00.000Z");
    assert.equal(e.incidents[0].observations, 5);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("partial or unknown snapshots do not close an active incident", () => {
  const { dir, store } = tempStore();
  try {
    store.record(snapshot("outage", "2026-12-08T01:00:00.000Z"));
    assert.ok(store.record(snapshot("partial_data", "2026-12-08T01:05:00.000Z")).active);
    const unknown = store.record(snapshot("unknown", "2026-12-08T01:10:00.000Z"));
    assert.ok(unknown.active);
    assert.equal(unknown.incidents[0].recoveredAt, null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("duplicate snapshots are idempotent", () => {
  const { dir, store } = tempStore();
  try {
    const s = snapshot("degraded", "2026-12-08T02:00:00.000Z");
    assert.equal(store.record(s).recorded, true);
    assert.equal(store.record(s).duplicate, true);
    assert.equal(store.list().incidents.length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("new incident starts after recovery", () => {
  const { dir, store } = tempStore();
  try {
    store.record(snapshot("degraded", "2026-12-08T03:00:00.000Z"));
    store.record(snapshot("operational", "2026-12-08T03:05:00.000Z"));
    const result = store.record(snapshot("outage", "2026-12-08T03:10:00.000Z"));
    assert.equal(result.incidents.length, 2);
    assert.notEqual(result.incidents[0].id, result.incidents[1].id);
    assert.equal(result.active.id, result.incidents.at(-1).id);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("corrupt journal fails closed", () => {
  const { dir, store } = tempStore();
  try {
    fs.writeFileSync(store.filePath, "{broken-json}\n");
    assert.throws(() => store.list(), { code: "GITHUB_RELIABILITY_STORE_CORRUPT" });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("semantically invalid journal records fail closed", () => {
  const { dir, store } = tempStore();
  try {
    const base = {
      eventId: "a".repeat(64),
      incidentId: "ghri_00000000-0000-0000-0000-000000000000",
      observedAt: "2026-12-08T04:00:00.000Z",
      status: "degraded"
    };
    fs.writeFileSync(store.filePath, JSON.stringify({ ...base, type: "UNKNOWN_EVENT" }) + "\n");
    assert.throws(() => store.list(), { code: "GITHUB_RELIABILITY_STORE_CORRUPT" });

    const validTypeWrongHash = { ...base, type: "INCIDENT_STARTED" };
    fs.writeFileSync(store.filePath, JSON.stringify(validTypeWrongHash) + "\n");
    assert.throws(() => store.list(), { code: "GITHUB_RELIABILITY_STORE_CORRUPT" });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("capacity limit does not overwrite old evidence", () => {
  const { dir, store } = tempStore({ maxBytes: 1024 });
  try {
    store.record(snapshot("degraded", "2026-12-08T04:00:00.000Z"));
    let full = false;
    for (let i = 1; i <= 100; i += 1) {
      const before = fs.readFileSync(store.filePath, "utf8");
      try {
        store.record(snapshot("outage", new Date(Date.parse("2026-12-08T04:00:00.000Z") + i * 60000).toISOString()));
      } catch (error) {
        assert.equal(error.code, "GITHUB_RELIABILITY_STORE_CAPACITY_REACHED");
        assert.equal(fs.readFileSync(store.filePath, "utf8"), before);
        full = true;
        break;
      }
    }
    assert.equal(full, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
