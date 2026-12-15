"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createEngine } = require("./engine");

test("Task Engine executes only owner-scoped browser read and records evidence", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x10-p0-integration-"));
  const browserAdapter = {
    allowedHosts: ["example.com"],
    async run(input) {
      assert.equal(input.url, "https://example.com");
      return {
        ok: true,
        finalUrl: "https://example.com/",
        title: "Example",
        journal: [{ action: "read", target: "body" }],
        postconditionVerified: true,
        evidenceLevel: "BROWSER_READBACK"
      };
    }
  };
  try {
    const engine = createEngine({ dataDir: dir, browserAdapter });
    const task = engine.createTask({ goal: "browser read https://example.com" });
    const result = await engine.runTask(task.id);
    assert.equal(result.state, "COMPLETED");
    assert.equal(result.steps[0].tool, "browser.read");
    assert.equal(result.proof.decision, "VERIFIED");
    assert.equal(engine.evidence.verify().ok, true);
    assert.ok(engine.evidence.read().some(record => record.entry.type === "STEP_VERIFIED"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Task Engine blocks browser goals if adapter is not configured", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x10-p0-no-browser-"));
  try {
    const engine = createEngine({ dataDir: dir });
    const task = engine.createTask({ goal: "browser read https://example.com" });
    const result = await engine.runTask(task.id);
    assert.equal(result.state, "BLOCKED");
    assert.equal(result.result.code, "TOOL_NOT_ALLOWLISTED");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
