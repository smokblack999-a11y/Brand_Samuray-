"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { DIMENSIONS } = require("./engine");
const { buildProvenance, main } = require("./provenance");

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x18-proof-"));
  const evidenceFiles = {};
  const metrics = DIMENSIONS.map(dimension => {
    const id = dimension + ".measured";
    const bytes = Buffer.from("verified artifact for " + dimension);
    const filename = id + ".txt";
    evidenceFiles[id] = filename;
    fs.writeFileSync(path.join(directory, filename), bytes, { mode: 0o600 });
    return {
      id, dimension, baseline: 100,
      candidate: dimension === "performance" ? 80 : 120,
      direction: dimension === "performance" ? "lower" : "higher",
      weight: 1, unit: "score", sampleCount: 25,
      evidenceRef: "ci://run/123/" + dimension,
      evidenceHash: crypto.createHash("sha256").update(bytes).digest("hex"),
      observedAt: "2026-12-06T10:00:00.000Z"
    };
  });
  const reportPath = path.join(directory, "report.json");
  fs.writeFileSync(reportPath, JSON.stringify({ metrics, evidenceFiles }), { mode: 0o600 });
  return { directory, reportPath, metrics, evidenceFiles };
}

test("binds report and every verified evidence artifact to source commit context", t => {
  const data = fixture(); t.after(() => fs.rmSync(data.directory, { recursive: true, force: true }));
  const manifest = buildProvenance({
    reportPath: data.reportPath, repository: "owner/repo", commit: "abc123",
    workflow: "quality.yml@refs/heads/main", runId: "456", runAttempt: "1"
  });
  assert.equal(manifest.kind, "SAMURAI_X18_QUALITY_EVIDENCE_PROVENANCE");
  assert.equal(manifest.source.commit, "abc123");
  assert.equal(manifest.decision, "ACCEPT");
  assert.equal(manifest.artifacts.length, 7);
  assert.equal(manifest.report.sha256, crypto.createHash("sha256").update(fs.readFileSync(data.reportPath)).digest("hex"));
  assert.ok(manifest.artifacts.every(item => /^[a-f0-9]{64}$/.test(item.sha256)));
});

test("fails closed when an evidence artifact changes after report creation", t => {
  const data = fixture(); t.after(() => fs.rmSync(data.directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(data.directory, data.evidenceFiles[data.metrics[0].id]), "tampered");
  assert.throws(() => buildProvenance({ reportPath: data.reportPath }),
    error => error.code === "QUALITY_EVIDENCE_DIGEST_MISMATCH");
});

test("rejects unsafe filenames and symlinked evidence files", t => {
  const data = fixture(); t.after(() => fs.rmSync(data.directory, { recursive: true, force: true }));
  const report = JSON.parse(fs.readFileSync(data.reportPath, "utf8"));
  report.evidenceFiles[report.metrics[0].id] = "../escape";
  fs.writeFileSync(data.reportPath, JSON.stringify(report));
  assert.throws(() => buildProvenance({ reportPath: data.reportPath }),
    error => error.code === "QUALITY_EVIDENCE_FILENAME_UNSAFE");
  report.evidenceFiles[report.metrics[0].id] = "linked-evidence.txt";
  const target = path.join(data.directory, "target.txt");
  fs.writeFileSync(target, "some bytes");
  try { fs.symlinkSync(target, path.join(data.directory, "linked-evidence.txt")); }
  catch (error) { if (error.code === "EPERM" || error.code === "ENOTSUP") return t.skip("Symlinks unavailable"); throw error; }
  fs.writeFileSync(data.reportPath, JSON.stringify(report));
  assert.throws(() => buildProvenance({ reportPath: data.reportPath }),
    error => error.code === "QUALITY_PROVENANCE_FILE_UNSAFE");
});

test("rejects a symlinked report directory", t => {
  const data = fixture(); t.after(() => fs.rmSync(data.directory, { recursive: true, force: true }));
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x18-parent-"));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const link = path.join(parent, "reports");
  try { fs.symlinkSync(data.directory, link, "dir"); }
  catch (error) { if (error.code === "EPERM" || error.code === "ENOTSUP") return t.skip("Symlinks unavailable"); throw error; }
  assert.throws(() => buildProvenance({ reportPath: path.join(link, "report.json") }),
    error => error.code === "QUALITY_PROVENANCE_DIRECTORY_UNSAFE");
});

test("CLI writes a non-clobbering provenance manifest to the runner temp directory", t => {
  const data = fixture();
  t.after(() => fs.rmSync(data.directory, { recursive: true, force: true }));
  const args = ["node", "provenance.js", "--report", data.reportPath];
  const env = {
    RUNNER_TEMP: data.directory,
    GITHUB_REPOSITORY: "owner/repo",
    GITHUB_SHA: "a".repeat(40),
    GITHUB_WORKFLOW_REF: "owner/repo/.github/workflows/quality.yml@refs/heads/main",
    GITHUB_RUN_ID: "12345",
    GITHUB_RUN_ATTEMPT: "1"
  };
  assert.equal(main(args, env), 0);
  const output = path.join(data.directory, "samurai-x18-provenance.json");
  const manifest = JSON.parse(fs.readFileSync(output, "utf8"));
  assert.equal(manifest.source.commit, "a".repeat(40));
  assert.equal(manifest.artifacts.length, 7);
  assert.equal(main(args, env), 64);
  assert.equal(fs.existsSync(output), true);
  assert.equal(fs.readdirSync(data.directory).some(name => name.startsWith("samurai-x18-provenance.json.tmp-")), false);
});
