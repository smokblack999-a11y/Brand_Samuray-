"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { DIMENSIONS, evaluateQualityGain, verifyEvidenceArtifact } = require("./engine");

const HASH = "a".repeat(64);
const timestamp = "2026-12-06T10:00:00.000Z";

function fixture(uplift = 0.2) {
  return DIMENSIONS.map(dimension => ({
    id: dimension + ".latency_or_score",
    dimension,
    baseline: 100,
    candidate: dimension === "performance" ? 100 * (1 - uplift) : 100 * (1 + uplift),
    direction: dimension === "performance" ? "lower" : "higher",
    weight: 1,
    unit: "ms_or_score",
    sampleCount: 100,
    evidenceRef: "ci://samurai/quality/" + dimension,
    evidenceHash: HASH,
    observedAt: timestamp
  }));
}

test("accepts only when every quality dimension reaches the +18% target", () => {
  const report = evaluateQualityGain({ metrics: fixture(0.2) });
  assert.equal(report.decision, "ACCEPT");
  assert.equal(report.overallUplift, 0.2);
  assert.equal(report.dimensions.length, 7);
  assert.ok(report.dimensions.every(item => item.status === "TARGET_MET"));
  assert.equal(report.evidence.independentArtifactVerification, "NOT_PERFORMED");
  assert.equal(Object.isFrozen(report), true);
  assert.equal(Object.isFrozen(report.dimensions), true);
});

test("does not let strong dimensions hide one dimension below +18%", () => {
  const metrics = fixture(0.3);
  metrics.find(item => item.dimension === "commercial").candidate = 110;
  const report = evaluateQualityGain({ metrics });
  assert.equal(report.decision, "HOLD");
  assert.equal(report.dimensions.find(item => item.dimension === "commercial").status, "BELOW_TARGET");
});

test("rejects any measured quality regression", () => {
  const metrics = fixture(0.2);
  metrics.find(item => item.dimension === "security").candidate = 95;
  const report = evaluateQualityGain({ metrics });
  assert.equal(report.decision, "REJECT");
  assert.equal(report.dimensions.find(item => item.dimension === "security").status, "REGRESSION");
});

test("requires evidence for all seven dimensions", () => {
  assert.throws(() => evaluateQualityGain({ metrics: fixture().slice(0, 6) }),
    error => error.code === "QUALITY_METRICS_INVALID");
});

test("rejects duplicate metric IDs", () => {
  const metrics = fixture();
  metrics[1].id = metrics[0].id;
  assert.throws(() => evaluateQualityGain({ metrics }),
    error => error.code === "QUALITY_METRIC_ID_INVALID");
});

test("rejects unsupported dimensions and unknown fields", () => {
  const metrics = fixture();
  metrics[0].dimension = "growth";
  assert.throws(() => evaluateQualityGain({ metrics }),
    error => error.code === "QUALITY_DIMENSION_INVALID");
  const other = fixture();
  other[0].unreviewedOverride = true;
  assert.throws(() => evaluateQualityGain({ metrics: other }),
    error => error.code === "QUALITY_METRIC_FIELD_UNKNOWN");
});

test("rejects missing evidence reference, invalid digest and timestamp", () => {
  for (const [field, value, code] of [
    ["evidenceRef", "", "QUALITY_EVIDENCE_REF_REQUIRED"],
    ["evidenceHash", "not-a-hash", "QUALITY_EVIDENCE_HASH_INVALID"],
    ["observedAt", "yesterday", "QUALITY_TIMESTAMP_INVALID"]
  ]) {
    const metrics = fixture();
    metrics[0][field] = value;
    assert.throws(() => evaluateQualityGain({ metrics }),
      error => error.code === code);
  }
});

test("rejects invalid baselines, sample counts and weights", () => {
  for (const [field, value, code] of [
    ["baseline", 0, "QUALITY_VALUE_INVALID"],
    ["candidate", -1, "QUALITY_VALUE_INVALID"],
    ["sampleCount", 0, "QUALITY_SAMPLE_COUNT_INVALID"],
    ["weight", 0, "QUALITY_WEIGHT_INVALID"]
  ]) {
    const metrics = fixture();
    metrics[0][field] = value;
    assert.throws(() => evaluateQualityGain({ metrics }),
      error => error.code === code);
  }
});

test("weights metrics within a dimension but weights dimensions equally", () => {
  const metrics = fixture(0.2);
  metrics.push({ ...metrics[0], id: "security.secondary", candidate: 120, weight: 3 });
  const report = evaluateQualityGain({ metrics });
  assert.equal(report.decision, "ACCEPT");
  assert.equal(report.dimensions.find(item => item.dimension === "security").uplift, 0.2);
  assert.equal(report.overallUplift, 0.2);
});

test("caps extreme metric uplift so it cannot dominate the score", () => {
  const metrics = fixture(0.2);
  metrics[0].candidate = 1000000;
  const report = evaluateQualityGain({ metrics });
  assert.equal(report.dimensions[0].uplift, 1);
  assert.equal(report.decision, "ACCEPT");
});

test("validates target and metric collection bounds", () => {
  assert.throws(() => evaluateQualityGain({ metrics: fixture(), targetUplift: 0 }),
    error => error.code === "QUALITY_TARGET_INVALID");
  assert.throws(() => evaluateQualityGain({ metrics: [] }),
    error => error.code === "QUALITY_METRICS_INVALID");
});

test("lower-is-better metrics calculate the correct direction", () => {
  const metrics = fixture(0.25);
  const performance = metrics.find(item => item.dimension === "performance");
  performance.candidate = 75;
  const report = evaluateQualityGain({ metrics });
  assert.equal(report.dimensions.find(item => item.dimension === "performance").uplift, 0.25);
  assert.equal(report.decision, "ACCEPT");
});

test("does not round a sub-threshold result up to the +18% acceptance boundary", () => {
  const metrics = fixture(0.2);
  metrics.find(item => item.dimension === "commercial").candidate = 117.999;
  const report = evaluateQualityGain({ metrics });
  assert.equal(report.decision, "HOLD");
  assert.equal(report.dimensions.find(item => item.dimension === "commercial").status, "BELOW_TARGET");
});

test("detects a small regression even when the displayed score rounds to zero", () => {
  const metrics = fixture(0.2);
  metrics.find(item => item.dimension === "security").candidate = 99.999;
  const report = evaluateQualityGain({ metrics });
  assert.equal(report.decision, "REJECT");
  assert.equal(report.dimensions.find(item => item.dimension === "security").status, "REGRESSION");
});

test("verifies evidence bytes against a SHA-256 digest", () => {
  const crypto = require("node:crypto");
  const content = Buffer.from("samurai evidence artifact", "utf8");
  const digest = crypto.createHash("sha256").update(content).digest("hex");
  const result = verifyEvidenceArtifact({ content, expectedHash: digest });
  assert.equal(result.verified, true);
  assert.equal(result.sha256, digest);
  assert.equal(result.byteLength, content.length);
  assert.equal(Object.isFrozen(result), true);
});

test("rejects evidence digest mismatch, empty content and oversized artifacts", () => {
  assert.throws(() => verifyEvidenceArtifact({ content: "evidence", expectedHash: HASH }),
    error => error.code === "QUALITY_EVIDENCE_DIGEST_MISMATCH");
  assert.throws(() => verifyEvidenceArtifact({ content: "", expectedHash: HASH }),
    error => error.code === "QUALITY_EVIDENCE_SIZE_INVALID");
  assert.throws(() => verifyEvidenceArtifact({ content: "12345", expectedHash: HASH, maxBytes: 4 }),
    error => error.code === "QUALITY_EVIDENCE_SIZE_INVALID");
});

test("rejects unsupported evidence content and unsafe size limits", () => {
  assert.throws(() => verifyEvidenceArtifact({ content: {}, expectedHash: HASH }),
    error => error.code === "QUALITY_EVIDENCE_CONTENT_INVALID");
  assert.throws(() => verifyEvidenceArtifact({ content: "x", expectedHash: HASH, maxBytes: 30 * 1024 * 1024 }),
    error => error.code === "QUALITY_EVIDENCE_SIZE_LIMIT_INVALID");
});

test("rejects a regressed metric even when another metric hides it in the same dimension", () => {
  const metrics = fixture(0.2);
  const security = metrics.find(item => item.dimension === "security");
  security.candidate = 150;
  metrics.push({ ...security, id: "security.regressed", candidate: 90, weight: 1 });
  const report = evaluateQualityGain({ metrics });
  const dimension = report.dimensions.find(item => item.dimension === "security");
  assert.equal(dimension.uplift, 0.2);
  assert.equal(dimension.status, "REGRESSION");
  assert.deepEqual(dimension.regressedMetrics, ["security.regressed"]);
  assert.equal(report.decision, "REJECT");
});
