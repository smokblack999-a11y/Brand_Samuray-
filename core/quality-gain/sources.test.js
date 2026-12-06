"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const S = require("./sources");
const B = require("./benchmark");
const C = require("./ci-summary");
const M = require("./measurement");
const I = require("./commercial-import");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "x18-sources-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "input");
  fs.mkdirSync(dir, { mode: 0o700 });
  const sha = "a".repeat(40);
  const at = "2026-12-06T10:00:00.000Z";
  const docs = {
    "ci-summary.json": {
      schemaVersion: 1, capturedAt: at, sourceRef: "ci://github.com/example/repo/actions/runs/7",
      runId: 7, workflow: "Core CI", commitSha: sha, runConclusion: "success",
      tests: { passed: 100, failed: 0, skipped: 2, total: 102 },
      jobs: [{ name: "tests", conclusion: "success", evidenceSha256: "b".repeat(64) }]
    },
    "npm-audit.json": {
      auditReportVersion: 2,
      metadata: { dependencies: { total: 42 }, vulnerabilities: { info: 0, low: 1, moderate: 2, high: 0, critical: 0 } }
    },
    "benchmark.json": {
      schemaVersion: 1, benchmarkName: "x18-evaluator-v1", capturedAt: at,
      sourceRef: "benchmark://samurai-x18/" + sha, commitSha: sha,
      warmupIterations: 5, iterations: 3, samplesMs: [1.1, 1.2, 1.3]
    },
    "maintainability.json": {
      schemaVersion: 1, capturedAt: at, sourceRef: "static-analysis://ci/run-7", commitSha: sha,
      tool: "eslint-json-adapter", filesScanned: 50, diagnostics: 5
    },
    "commercial.json": {
      schemaVersion: 1, capturedAt: at, sourceRef: "crm://tenant-1/report-7",
      system: "CRM export", currency: "KZT", attributionWindowDays: 30,
      qualifiedLeadCount: 20, revenuePerQualifiedLeadSamples: [12000, 15000, 13000]
    }
  };
  for (const [name, value] of Object.entries(docs)) fs.writeFileSync(path.join(dir, name), JSON.stringify(value), { mode: 0o600 });
  return { root, dir, docs, sha, at };
}

test("adapts five real evidence documents into seven X18 dimensions", t => {
  const f = fixture(t);
  const snapshot = S.buildSnapshot(f.dir);
  assert.equal(snapshot.metrics.length, 7);
  assert.deepEqual(new Set(snapshot.metrics.map(x => x.dimension)), new Set(["security", "reliability", "correctness", "performance", "maintainability", "observability", "commercial"]));
  assert.equal(snapshot.sourceEvidence.length, 5);
  for (const source of snapshot.sourceEvidence) assert.match(source.sha256, /^[a-f0-9]{64}$/);
  assert.equal(snapshot.metrics.find(x => x.dimension === "commercial").samples[0], 12000);
  assert.equal(M.validateSnapshot(snapshot, "candidate").size, 7);
});

test("security score penalizes weighted vulnerability findings", () => {
  const a = S.adaptAudit({ metadata: { dependencies: { total: 100 }, vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 } } });
  const b = S.adaptAudit({ metadata: { dependencies: { total: 100 }, vulnerabilities: { info: 0, low: 1, moderate: 1, high: 1, critical: 0 } } });
  assert.equal(a.score, 1);
  assert.ok(b.score < a.score);
});

test("CI adapter separates test correctness, job reliability and evidence coverage", () => {
  const x = S.adaptCi({
    schemaVersion: 1, capturedAt: "2026-12-06T10:00:00.000Z", sourceRef: "ci://github.com/x/y/run/1",
    runId: 1, workflow: "CI", commitSha: "a".repeat(40), runConclusion: "success",
    tests: { passed: 8, failed: 2, skipped: 0, total: 10 },
    jobs: [
      { name: "test", conclusion: "success", evidenceSha256: "b".repeat(64) },
      { name: "security", conclusion: "failure", evidenceSha256: "c".repeat(64) }
    ]
  });
  assert.equal(x.correctness, .8);
  assert.equal(x.reliability, .5);
  assert.equal(x.observability, 1);
  const partial = S.adaptCi({ schemaVersion: 1, capturedAt: "2026-12-06T10:00:00.000Z", sourceRef: "ci://github.com/x/y/run/1", runId: 1, workflow: "CI", commitSha: "a".repeat(40), runConclusion: "success", tests: { passed: 8, failed: 2, skipped: 0, total: 10 }, jobs: [{ name: "test", conclusion: "success", evidenceSha256: "b".repeat(64) }, { name: "audit", conclusion: "skipped" }] });
  assert.equal(partial.observability, .5);
});

test("rejects CI arithmetic mismatch and malformed audit data", t => {
  const f = fixture(t);
  f.docs["ci-summary.json"].tests.total = 999;
  fs.writeFileSync(path.join(f.dir, "ci-summary.json"), JSON.stringify(f.docs["ci-summary.json"]));
  assert.throws(() => S.buildSnapshot(f.dir), e => e.code === "X18_CI_TEST_TOTALS_INVALID");
  assert.throws(() => S.adaptAudit({ metadata: { dependencies: { total: 0 }, vulnerabilities: {} } }), e => e.code === "X18_SOURCE_NUMBER_INVALID");
});

test("benchmark is pinned to a commit and returns finite samples", () => {
  const previous = process.env.SAMURAI_COMMIT_SHA;
  const original = process.env.GITHUB_SHA;
  delete process.env.GITHUB_SHA;
  process.env.SAMURAI_COMMIT_SHA = "a".repeat(40);
  const b = B.runBenchmark();
  if (previous === undefined) delete process.env.SAMURAI_COMMIT_SHA; else process.env.SAMURAI_COMMIT_SHA = previous;
  if (original !== undefined) process.env.GITHUB_SHA = original;
  assert.equal(b.benchmarkName, "x18-evaluator-v1");
  assert.equal(b.samplesMs.length, B.RUNS);
  assert.ok(b.samplesMs.every(x => Number.isFinite(x) && x > 0));
  assert.equal(b.commitSha.length, 40);
});

test("TAP parser aggregates multiple Node test runs", () => {
  const tap = "# tests 4\n# pass 3\n# fail 1\n# skipped 0\n# tests 6\n# pass 6\n# fail 0\n# skipped 0\n";
  assert.deepEqual(C.parseTap(tap), { passed: 9, failed: 1, skipped: 0, total: 10 });
});

test("TAP parser rejects absent/inconsistent summaries", () => {
  assert.throws(() => C.parseTap("no summary"), /incomplete or inconsistent/);
  assert.throws(() => C.parseTap("# tests 2\n# pass 1\n# fail 0\n# skipped 0\n"), /incomplete or inconsistent/);
});

test("CI summary creation binds run metadata and exact TAP bytes", t => {
  const f = fixture(t);
  const tap = path.join(f.root, "tests.tap"), out = path.join(f.root, "ci-summary.json");
  const bytes = Buffer.from("# tests 2\n# pass 2\n# fail 0\n# skipped 0\n");
  fs.writeFileSync(tap, bytes);
  const summary = C.createSummary({
    tapPath: tap, output: out,
    env: { X18_TEST_STEP_OUTCOME: "success", GITHUB_REPOSITORY: "owner/repo", GITHUB_RUN_ID: "55", GITHUB_SHA: "a".repeat(40), GITHUB_WORKFLOW: "Core CI" }
  });
  assert.equal(summary.tests.passed, 2);
  assert.equal(summary.jobs[0].evidenceSha256, crypto.createHash("sha256").update(bytes).digest("hex"));
  assert.throws(() => C.createSummary({ tapPath: tap, output: out, env: { X18_TEST_STEP_OUTCOME: "success", GITHUB_REPOSITORY: "owner/repo", GITHUB_RUN_ID: "55", GITHUB_SHA: "a".repeat(40) } }), /overwrite/);
});

test("source snapshot writer refuses overwrite", t => {
  const f = fixture(t), out = path.join(f.root, "snapshot.json");
  const result = S.writeSnapshot({ inputDir: f.dir, output: out });
  assert.equal(result.status, "SNAPSHOT_CREATED");
  assert.throws(() => S.writeSnapshot({ inputDir: f.dir, output: out }), e => e.code === "X18_SOURCE_OUTPUT_EXISTS");
});

test("rejects symlinked source artifacts", t => {
  const f = fixture(t), original = path.join(f.dir, "ci-summary.json"), link = path.join(f.root, "ci-summary.json");
  try { fs.symlinkSync(original, link); } catch (e) { if (["EPERM", "ENOTSUP"].includes(e.code)) return t.skip("symlinks unavailable"); throw e; }
  fs.unlinkSync(original);
  fs.symlinkSync(link, original);
  assert.throws(() => S.buildSnapshot(f.dir), e => e.code === "X18_SOURCE_FILE_UNSAFE");
});

test("commercial adapter preserves zero-revenue observations and rejects negative values", () => {
  const base = { schemaVersion: 1, capturedAt: "2026-12-06T10:00:00.000Z", sourceRef: "crm://tenant/report", system: "CRM", currency: "KZT", attributionWindowDays: 30, qualifiedLeadCount: 2, revenuePerQualifiedLeadSamples: [0, 2] };
  assert.deepEqual(S.adaptCommercial(base), [0, 2]);
  assert.throws(() => S.adaptCommercial({ ...base, currency: "USD" }), e => e.code === "X18_COMMERCIAL_SCHEMA_INVALID");
  assert.throws(() => S.adaptCommercial({ ...base, revenuePerQualifiedLeadSamples: [-1] }), e => e.code === "X18_SOURCE_SAMPLES_INVALID");
  assert.throws(() => S.adaptCommercial({ ...base, revenuePerQualifiedLeadSamples: [1.5] }), e => e.code === "X18_COMMERCIAL_REVENUE_INVALID");
});

test("commercial importer output satisfies the source adapter without leaking lead keys", t => {
  const input = {
    schemaVersion: 1, system: "CRM", currency: "KZT", attributionWindowDays: 30,
    asOf: "2026-12-01T00:00:00.000Z",
    records: [
      { leadKey: "a".repeat(64), qualifiedAt: "2026-10-01T00:00:00.000Z", revenueKzt: 0 },
      { leadKey: "b".repeat(64), qualifiedAt: "2026-10-15T00:00:00.000Z", revenueKzt: 15000 }
    ]
  };
  const report = I.normalizeExport(input, Buffer.from(JSON.stringify(input)), { capturedAt: "2026-12-07T00:00:00.000Z" });
  assert.deepEqual(S.adaptCommercial(report), [0, 15000]);
  assert.equal(JSON.stringify(report).includes("a".repeat(64)), false);
});

test("benchmark refuses to invent an unpinned commit identity", () => { const previous = process.env.SAMURAI_COMMIT_SHA; delete process.env.SAMURAI_COMMIT_SHA; const original = process.env.GITHUB_SHA; delete process.env.GITHUB_SHA; assert.throws(() => B.runBenchmark(), /real 40-character commit SHA/); if (previous !== undefined) process.env.SAMURAI_COMMIT_SHA = previous; if (original !== undefined) process.env.GITHUB_SHA = original; });

test("full evidence adapters produce a pair-compatible measurement report", t => {
  const f = fixture(t);
  const before = S.buildSnapshot(f.dir);
  const candidateDir = path.join(f.root, "candidate");
  fs.cpSync(f.dir, candidateDir, { recursive: true });
  const candidateCi = JSON.parse(fs.readFileSync(path.join(candidateDir, "ci-summary.json"), "utf8"));
  candidateCi.commitSha = "c".repeat(40);
  candidateCi.runId = 8;
  candidateCi.sourceRef = "ci://github.com/example/repo/actions/runs/8";
  candidateCi.tests = { passed: 102, failed: 0, skipped: 0, total: 102 };
  candidateCi.jobs[0].conclusion = "success";
  fs.writeFileSync(path.join(candidateDir, "ci-summary.json"), JSON.stringify(candidateCi));
  const candidateBenchmark = JSON.parse(fs.readFileSync(path.join(candidateDir, "benchmark.json"), "utf8"));
  candidateBenchmark.commitSha = candidateCi.commitSha;
  candidateBenchmark.sourceRef = "benchmark://samurai-x18/" + candidateCi.commitSha;
  candidateBenchmark.samplesMs = [0.8, 0.9, 1.0];
  candidateBenchmark.iterations = 3;
  fs.writeFileSync(path.join(candidateDir, "benchmark.json"), JSON.stringify(candidateBenchmark));
  const candidateMaintainability = JSON.parse(fs.readFileSync(path.join(candidateDir, "maintainability.json"), "utf8"));
  candidateMaintainability.commitSha = candidateCi.commitSha;
  candidateMaintainability.diagnostics = 2;
  fs.writeFileSync(path.join(candidateDir, "maintainability.json"), JSON.stringify(candidateMaintainability));
  const candidateCommercial = JSON.parse(fs.readFileSync(path.join(candidateDir, "commercial.json"), "utf8"));
  candidateCommercial.revenuePerQualifiedLeadSamples = [15000, 16000, 17000];
  fs.writeFileSync(path.join(candidateDir, "commercial.json"), JSON.stringify(candidateCommercial));
  const after = S.buildSnapshot(candidateDir);
  const built = M.buildMeasurementReport({
    baseline: before, candidate: after,
    baselineBytes: Buffer.from(JSON.stringify(before)),
    candidateBytes: Buffer.from(JSON.stringify(after)),
    baselineRef: "baseline.json", candidateRef: "candidate.json"
  });
  assert.equal(built.report.metrics.length, 7);
  const securityEvidence = JSON.parse(built.artifacts.find(x => x.filename.includes("security.")).bytes.toString("utf8"));
  assert.equal(securityEvidence.sourceSnapshots.baselineSourceEvidence.length, 5);
  assert.equal(securityEvidence.sourceSnapshots.candidateSourceEvidence.length, 5);
  assert.equal(built.report.metrics.find(x => x.dimension === "commercial").candidate, 16000);
});

test("rejects benchmark or maintainability artifacts from a different commit", t => {
  const f = fixture(t);
  const benchmark = JSON.parse(fs.readFileSync(path.join(f.dir, "benchmark.json"), "utf8"));
  benchmark.commitSha = "f".repeat(40);
  fs.writeFileSync(path.join(f.dir, "benchmark.json"), JSON.stringify(benchmark));
  assert.throws(() => S.buildSnapshot(f.dir), e => e.code === "X18_SOURCE_COMMIT_MISMATCH");
});
