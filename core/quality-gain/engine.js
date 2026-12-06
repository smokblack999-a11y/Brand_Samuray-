"use strict";

const DIMENSIONS = Object.freeze([
  "security",
  "reliability",
  "correctness",
  "performance",
  "maintainability",
  "observability",
  "commercial"
]);
const TARGET_UPLIFT = 0.18;
const MAX_METRICS = 100;
const HASH = /^[a-f0-9]{64}$/;
const DIMENSION_SET = new Set(DIMENSIONS);

function qualityError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function validateMetric(metric, index, ids) {
  if (!metric || typeof metric !== "object" || Array.isArray(metric)) {
    throw qualityError("QUALITY_METRIC_INVALID", `Metric ${index} must be an object`);
  }
  const allowed = new Set([
    "id", "dimension", "baseline", "candidate", "direction",
    "weight", "unit", "sampleCount", "evidenceRef", "evidenceHash", "observedAt"
  ]);
  if (Object.keys(metric).some(key => !allowed.has(key))) {
    throw qualityError("QUALITY_METRIC_FIELD_UNKNOWN", `Metric ${index} contains an unsupported field`);
  }
  if (typeof metric.id !== "string" || !/^[a-zA-Z0-9._:-]{1,80}$/.test(metric.id) || ids.has(metric.id)) {
    throw qualityError("QUALITY_METRIC_ID_INVALID", `Metric ${index} has an invalid or duplicate id`);
  }
  ids.add(metric.id);
  if (!DIMENSION_SET.has(metric.dimension)) {
    throw qualityError("QUALITY_DIMENSION_INVALID", `Metric ${index} uses an unsupported quality dimension`);
  }
  if (!finiteNumber(metric.baseline) || metric.baseline <= 0 ||
      !finiteNumber(metric.candidate) || metric.candidate < 0) {
    throw qualityError("QUALITY_VALUE_INVALID", `Metric ${index} requires a positive baseline and a non-negative candidate`);
  }
  if (metric.direction !== "higher" && metric.direction !== "lower") {
    throw qualityError("QUALITY_DIRECTION_INVALID", `Metric ${index} direction must be higher or lower`);
  }
  if (!finiteNumber(metric.weight) || metric.weight <= 0 || metric.weight > 1000) {
    throw qualityError("QUALITY_WEIGHT_INVALID", `Metric ${index} weight must be greater than 0 and at most 1000`);
  }
  if (typeof metric.unit !== "string" || metric.unit.length < 1 || metric.unit.length > 24) {
    throw qualityError("QUALITY_UNIT_INVALID", `Metric ${index} requires a short unit`);
  }
  if (!Number.isSafeInteger(metric.sampleCount) || metric.sampleCount < 1 || metric.sampleCount > 1000000000) {
    throw qualityError("QUALITY_SAMPLE_COUNT_INVALID", `Metric ${index} requires a positive bounded sampleCount`);
  }
  if (typeof metric.evidenceRef !== "string" || metric.evidenceRef.trim().length < 3 || metric.evidenceRef.length > 512) {
    throw qualityError("QUALITY_EVIDENCE_REF_REQUIRED", `Metric ${index} requires an evidence reference`);
  }
  if (typeof metric.evidenceHash !== "string" || !HASH.test(metric.evidenceHash)) {
    throw qualityError("QUALITY_EVIDENCE_HASH_INVALID", `Metric ${index} requires a lowercase SHA-256 evidence digest`);
  }
  if (typeof metric.observedAt !== "string" || !Number.isFinite(Date.parse(metric.observedAt)) ||
      new Date(metric.observedAt).toISOString() !== metric.observedAt) {
    throw qualityError("QUALITY_TIMESTAMP_INVALID", `Metric ${index} requires an ISO-8601 UTC timestamp`);
  }
  return Object.freeze({ ...metric });
}


function verifyEvidenceArtifact({ content, expectedHash, maxBytes = 5 * 1024 * 1024 } = {}) {
  if (typeof expectedHash !== "string" || !HASH.test(expectedHash)) {
    throw qualityError("QUALITY_EVIDENCE_HASH_INVALID", "A lowercase SHA-256 digest is required");
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 25 * 1024 * 1024) {
    throw qualityError("QUALITY_EVIDENCE_SIZE_LIMIT_INVALID", "Evidence size limit must be between 1 byte and 25 MiB");
  }
  let bytes;
  if (typeof content === "string") bytes = Buffer.from(content, "utf8");
  else if (Buffer.isBuffer(content) || content instanceof Uint8Array) bytes = Buffer.from(content);
  else throw qualityError("QUALITY_EVIDENCE_CONTENT_INVALID", "Evidence content must be a string or byte array");
  if (bytes.length === 0 || bytes.length > maxBytes) {
    throw qualityError("QUALITY_EVIDENCE_SIZE_INVALID", "Evidence artifact is empty or exceeds its size limit");
  }
  const actual = require("node:crypto").createHash("sha256").update(bytes).digest();
  const expected = Buffer.from(expectedHash, "hex");
  const verified = require("node:crypto").timingSafeEqual(actual, expected);
  if (!verified) throw qualityError("QUALITY_EVIDENCE_DIGEST_MISMATCH", "Evidence artifact digest does not match");
  return deepFreeze({ verified: true, sha256: actual.toString("hex"), byteLength: bytes.length });
}

function metricUplift(metric) {
  const raw = metric.direction === "higher"
    ? (metric.candidate - metric.baseline) / metric.baseline
    : (metric.baseline - metric.candidate) / metric.baseline;
  // Bound outliers so one extreme metric cannot dominate the composite score.
  return Math.max(-1, Math.min(1, raw));
}

function round(value) {
  return Math.round(value * 10000) / 10000;
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/**
 * Deterministic, evidence-referenced quality gate.
 *
 * The evaluator validates declared measurements; it does not independently
 * authenticate benchmark artifacts or prove that their source is truthful.
 */
function evaluateQualityGain({ metrics, targetUplift = TARGET_UPLIFT } = {}) {
  if (!Array.isArray(metrics) || metrics.length < DIMENSIONS.length || metrics.length > MAX_METRICS) {
    throw qualityError("QUALITY_METRICS_INVALID", `Provide between ${DIMENSIONS.length} and ${MAX_METRICS} metrics`);
  }
  if (!finiteNumber(targetUplift) || targetUplift <= 0 || targetUplift > 1) {
    throw qualityError("QUALITY_TARGET_INVALID", "targetUplift must be greater than 0 and at most 1");
  }

  const ids = new Set();
  const validated = metrics.map((metric, index) => validateMetric(metric, index, ids));
  const grouped = new Map(DIMENSIONS.map(dimension => [dimension, []]));
  for (const metric of validated) grouped.get(metric.dimension).push(metric);

  const rawUplifts = new Map();
  const dimensions = DIMENSIONS.map(dimension => {
    const items = grouped.get(dimension);
    if (items.length === 0) {
      return { dimension, status: "MISSING_EVIDENCE", uplift: null, metricCount: 0, sampleCount: 0 };
    }
    const totalWeight = items.reduce((sum, metric) => sum + metric.weight, 0);
    const uplift = items.reduce((sum, metric) => sum + metricUplift(metric) * metric.weight, 0) / totalWeight;
    rawUplifts.set(dimension, uplift);
    const regressedMetrics = items.filter(metric => metricUplift(metric) < 0).map(metric => metric.id);
    return {
      dimension,
      status: regressedMetrics.length > 0 || uplift < 0 ? "REGRESSION" : uplift + 1e-12 >= targetUplift ? "TARGET_MET" : "BELOW_TARGET",
      uplift: round(uplift),
      metricCount: items.length,
      sampleCount: items.reduce((sum, metric) => sum + metric.sampleCount, 0),
      regressedMetrics
    };
  });

  const complete = dimensions.every(item => item.uplift !== null);
  const overallUplift = complete
    ? [...rawUplifts.values()].reduce((sum, value) => sum + value, 0) / dimensions.length
    : null;
  const regressions = dimensions.filter(item => item.uplift !== null && rawUplifts.get(item.dimension) < 0);
  const targetMet = complete && dimensions.every(item => rawUplifts.get(item.dimension) + 1e-12 >= targetUplift);
  const decision = regressions.length > 0 ? "REJECT" : targetMet ? "ACCEPT" : "HOLD";

  return deepFreeze({
    schemaVersion: 1,
    evaluator: "SAMURAI_X18_QUALITY_GAIN",
    targetUplift,
    decision,
    overallUplift: overallUplift === null ? null : round(overallUplift),
    dimensions,
    evidence: {
      metricCount: validated.length,
      dimensionCount: dimensions.filter(item => item.uplift !== null).length,
      totalSamples: validated.reduce((sum, metric) => sum + metric.sampleCount, 0),
      declaredDigests: validated.length,
      independentArtifactVerification: "NOT_PERFORMED"
    },
    rules: {
      allDimensionsMustMeetTarget: true,
      regressionsBlockAcceptance: true,
      targetAppliesPerDimension: true,
      metricUpliftClampedTo: [-1, 1]
    }
  });
}

module.exports = { DIMENSIONS, TARGET_UPLIFT, evaluateQualityGain, verifyEvidenceArtifact };
