"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { DIMENSIONS } = require("./engine");

const CLI = path.join(__dirname, "cli.js");
const HASH = "b".repeat(64);

function makeReport(uplift = 0.2) {
  return {
    metrics: DIMENSIONS.map(dimension => ({
      id: dimension + ".sample",
      dimension,
      baseline: 100,
      candidate: dimension === "performance" ? 100 * (1 - uplift) : 100 * (1 + uplift),
      direction: dimension === "performance" ? "lower" : "higher",
      weight: 1,
      unit: "score",
      sampleCount: 50,
      evidenceRef: "ci://quality/" + dimension,
      evidenceHash: HASH,
      observedAt: "2026-12-06T10:00:00.000Z"
    }))
  };
}

function runCli(t, content) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x18-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const reportPath = path.join(directory, "report.json");
  fs.writeFileSync(reportPath, typeof content === "string" ? content : JSON.stringify(content), { mode: 0o600 });
  return spawnSync(process.execPath, [CLI, reportPath], { encoding: "utf8" });
}

test("CLI exits 0 and prints ACCEPT for a complete +18% report", t => {
  const result = runCli(t, makeReport());
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).decision, "ACCEPT");
});

test("CLI exits 2 for HOLD and 3 for REJECT", t => {
  const below = makeReport(0.1);
  const hold = runCli(t, below);
  assert.equal(hold.status, 2);
  assert.equal(JSON.parse(hold.stdout).decision, "HOLD");

  const regressed = makeReport();
  regressed.metrics.find(item => item.dimension === "security").candidate = 90;
  const reject = runCli(t, regressed);
  assert.equal(reject.status, 3);
  assert.equal(JSON.parse(reject.stdout).decision, "REJECT");
});

test("CLI fails closed on malformed JSON and missing dimensions", t => {
  const malformed = runCli(t, "{not-json");
  assert.equal(malformed.status, 64);
  assert.match(malformed.stderr, /QUALITY_REPORT_READ_FAILED/);

  const incomplete = makeReport();
  incomplete.metrics.pop();
  const invalid = runCli(t, incomplete);
  assert.equal(invalid.status, 64);
  assert.match(invalid.stderr, /QUALITY_METRICS_INVALID/);
});

test("CLI rejects a symbolic-link report path", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x18-link-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const actual = path.join(directory, "actual.json");
  const link = path.join(directory, "link.json");
  fs.writeFileSync(actual, JSON.stringify(makeReport()));
  try {
    fs.symlinkSync(actual, link);
  } catch (error) {
    if (error.code === "EPERM" || error.code === "ENOTSUP") return t.skip("Symlinks are unavailable on this platform");
    throw error;
  }
  const result = spawnSync(process.execPath, [CLI, link], { encoding: "utf8" });
  assert.equal(result.status, 64);
  assert.match(result.stderr, /QUALITY_REPORT_FILE_UNSAFE/);
});
