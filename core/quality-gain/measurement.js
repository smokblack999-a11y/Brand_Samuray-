"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DIMENSIONS } = require("./engine");

const MAX_METRICS = 100;
const MAX_SAMPLES = 10000;
const MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024;
const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const SAFE_SOURCE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[A-Za-z0-9._:/-]{1,500}$/;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function median(samples) {
  if (!Array.isArray(samples) || samples.length < 1 || samples.length > MAX_SAMPLES ||
      samples.some(value => typeof value !== "number" || !Number.isFinite(value) || value < 0)) {
    fail("X18_MEASUREMENT_SAMPLES_INVALID", "Samples must be 1..10000 finite non-negative numbers");
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function parseSnapshot(file) {
  if (typeof file !== "string" || !file.trim()) {
    fail("X18_MEASUREMENT_PATH_REQUIRED", "Snapshot path is required");
  }

  const resolved = path.resolve(file);
  let descriptor;
  try {
    const before = fs.lstatSync(resolved);
    if (!before.isFile() || before.isSymbolicLink()) {
      fail("X18_MEASUREMENT_FILE_UNSAFE", "Snapshot must be a regular non-symlink file");
    }
    if (before.size < 2 || before.size > MAX_SNAPSHOT_BYTES) {
      fail("X18_MEASUREMENT_SIZE_INVALID", "Snapshot must be between 2 bytes and 5 MiB");
    }

    descriptor = fs.openSync(
      resolved,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)
    );
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) {
      fail("X18_MEASUREMENT_FILE_RACE", "Snapshot changed during safe open");
    }

    const bytes = fs.readFileSync(descriptor);
    if (bytes.length > MAX_SNAPSHOT_BYTES) {
      fail("X18_MEASUREMENT_SIZE_INVALID", "Snapshot exceeds the 5 MiB limit");
    }

    let value;
    try {
      value = JSON.parse(bytes.toString("utf8"));
    } catch {
      fail("X18_MEASUREMENT_JSON_INVALID", "Snapshot is not valid JSON");
    }
    return { value, bytes, resolved };
  } catch (error) {
    if (error && error.code && error.code.startsWith("X18_")) throw error;
    fail("X18_MEASUREMENT_READ_FAILED", "Snapshot could not be read safely");
  } finally {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch {}
    }
  }
}

function validateSnapshot(snapshot, label) {
  const allowed = new Set(["schemaVersion", "capturedAt", "sourceRef", "sourceEvidence", "metrics"]);
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) ||
      Object.keys(snapshot).some(key => !allowed.has(key))) {
    fail("X18_MEASUREMENT_SCHEMA_INVALID", label + " snapshot has an unsupported shape");
  }

  if (snapshot.schemaVersion !== 1 ||
      typeof snapshot.capturedAt !== "string" ||
      !Number.isFinite(Date.parse(snapshot.capturedAt)) ||
      new Date(snapshot.capturedAt).toISOString() !== snapshot.capturedAt) {
    fail("X18_MEASUREMENT_METADATA_INVALID", label + " snapshot requires schemaVersion 1 and ISO UTC capturedAt");
  }

  if (typeof snapshot.sourceRef !== "string" || !SAFE_SOURCE.test(snapshot.sourceRef)) {
    fail("X18_MEASUREMENT_SOURCE_INVALID", label + " sourceRef must be a safe URI without credentials or query data");
  }

  if (snapshot.sourceEvidence !== undefined) {
    if (!Array.isArray(snapshot.sourceEvidence) || snapshot.sourceEvidence.length < 1 || snapshot.sourceEvidence.length > 20) {
      fail("X18_MEASUREMENT_SOURCE_EVIDENCE_INVALID", label + " sourceEvidence must contain 1..20 source artifacts");
    }
    const names = new Set();
    for (const item of snapshot.sourceEvidence) {
      if (!item || typeof item !== "object" || Array.isArray(item) ||
          Object.keys(item).some(key => !["artifact", "sha256", "byteLength"].includes(key)) ||
          typeof item.artifact !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(item.artifact) ||
          names.has(item.artifact) || typeof item.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(item.sha256) ||
          !Number.isSafeInteger(item.byteLength) || item.byteLength < 1 || item.byteLength > MAX_SNAPSHOT_BYTES) {
        fail("X18_MEASUREMENT_SOURCE_EVIDENCE_INVALID", label + " sourceEvidence entry is invalid");
      }
      names.add(item.artifact);
    }
  }

  if (!Array.isArray(snapshot.metrics) ||
      snapshot.metrics.length < DIMENSIONS.length ||
      snapshot.metrics.length > MAX_METRICS) {
    fail("X18_MEASUREMENT_METRICS_INVALID", label + " snapshot must contain 7..100 metrics");
  }

  const metrics = new Map();
  for (const metric of snapshot.metrics) {
    const fields = new Set(["id", "dimension", "direction", "unit", "samples"]);
    if (!metric || typeof metric !== "object" || Array.isArray(metric) ||
        Object.keys(metric).some(key => !fields.has(key))) {
      fail("X18_MEASUREMENT_METRIC_INVALID", label + " metric has an unsupported shape");
    }
    if (typeof metric.id !== "string" || !SAFE_ID.test(metric.id) || metrics.has(metric.id)) {
      fail("X18_MEASUREMENT_ID_INVALID", label + " metric ID is unsafe or duplicated");
    }
    if (!DIMENSIONS.includes(metric.dimension) ||
        !["higher", "lower"].includes(metric.direction) ||
        typeof metric.unit !== "string" ||
        !/^[A-Za-z0-9%._/-]{1,24}$/.test(metric.unit)) {
      fail("X18_MEASUREMENT_DEFINITION_INVALID", label + " metric definition is invalid");
    }

    metrics.set(metric.id, Object.freeze({
      id: metric.id,
      dimension: metric.dimension,
      direction: metric.direction,
      unit: metric.unit,
      samples: Object.freeze([...metric.samples]),
      median: median(metric.samples)
    }));
  }

  const covered = new Set([...metrics.values()].map(metric => metric.dimension));
  if (covered.size !== DIMENSIONS.length) {
    fail("X18_MEASUREMENT_DIMENSIONS_INCOMPLETE", label + " snapshot must cover all seven dimensions");
  }
  return metrics;
}

function validatePair(baseline, candidate) {
  const before = validateSnapshot(baseline, "baseline");
  const after = validateSnapshot(candidate, "candidate");
  if (before.size !== after.size) {
    fail("X18_MEASUREMENT_PAIR_MISMATCH", "Baseline and candidate metric sets differ");
  }

  for (const [id, left] of before) {
    const right = after.get(id);
    if (!right || left.dimension !== right.dimension ||
        left.direction !== right.direction || left.unit !== right.unit) {
      fail("X18_MEASUREMENT_PAIR_MISMATCH", "Metric definitions differ: " + id);
    }
    if (left.median <= 0) {
      fail("X18_MEASUREMENT_BASELINE_INVALID", "Baseline median must be positive: " + id);
    }
  }
  return { before, after };
}

function buildMeasurementReport({
  baseline, candidate, baselineBytes, candidateBytes, baselineRef, candidateRef
}) {
  const { before, after } = validatePair(baseline, candidate);
  const metrics = [];
  const evidenceFiles = {};
  const artifacts = [];

  for (const id of [...before.keys()].sort()) {
    const left = before.get(id);
    const right = after.get(id);
    const filename = "evidence-" + id + ".json";
    const evidence = {
      schemaVersion: 1,
      kind: "SAMURAI_X18_RAW_MEASUREMENT_EVIDENCE",
      metricId: id,
      dimension: right.dimension,
      direction: right.direction,
      unit: right.unit,
      baseline: {
        sourceRef: baseline.sourceRef,
        capturedAt: baseline.capturedAt,
        samples: left.samples,
        median: left.median
      },
      candidate: {
        sourceRef: candidate.sourceRef,
        capturedAt: candidate.capturedAt,
        samples: right.samples,
        median: right.median
      },
      sourceSnapshots: {
        baselineSha256: sha256(baselineBytes),
        candidateSha256: sha256(candidateBytes),
        baselineRef,
        candidateRef,
        baselineSourceEvidence: baseline.sourceEvidence || [],
        candidateSourceEvidence: candidate.sourceEvidence || []
      }
    };

    const bytes = Buffer.from(JSON.stringify(evidence, null, 2) + "\n");
    const digest = sha256(bytes);
    evidenceFiles[id] = filename;
    metrics.push({
      id,
      dimension: right.dimension,
      baseline: left.median,
      candidate: right.median,
      direction: right.direction,
      weight: 1,
      unit: right.unit,
      sampleCount: right.samples.length,
      evidenceRef: "local-evidence://" + filename,
      evidenceHash: digest,
      observedAt: candidate.capturedAt
    });
    artifacts.push({ filename, bytes, sha256: digest });
  }

  return {
    report: {
      schemaVersion: 1,
      targetUplift: 0.18,
      metrics,
      evidenceFiles,
      measurement: {
        method: "median-of-raw-samples",
        baselineCapturedAt: baseline.capturedAt,
        candidateCapturedAt: candidate.capturedAt,
        baselineSourceRef: baseline.sourceRef,
        candidateSourceRef: candidate.sourceRef,
        baselineSnapshotSha256: sha256(baselineBytes),
        candidateSnapshotSha256: sha256(candidateBytes)
      }
    },
    artifacts
  };
}

function resolveOutputDirectory(directory) {
  if (typeof directory !== "string" || !directory.trim()) {
    fail("X18_MEASUREMENT_OUTPUT_REQUIRED", "Output directory is required");
  }

  const output = path.resolve(directory);
  const parent = path.dirname(output);
  try {
    if (fs.realpathSync(parent) !== parent) {
      fail("X18_MEASUREMENT_OUTPUT_UNSAFE", "Output parent contains symlink components");
    }
    if (fs.existsSync(output)) {
      fail("X18_MEASUREMENT_OUTPUT_EXISTS", "Output directory already exists; refusing to overwrite");
    }
  } catch (error) {
    if (error && error.code && error.code.startsWith("X18_")) throw error;
    fail("X18_MEASUREMENT_OUTPUT_UNSAFE", "Output parent could not be resolved safely");
  }
  return output;
}

function writeExclusive(directory, filename, bytes) {
  const file = path.join(directory, filename);
  const descriptor = fs.openSync(
    file,
    fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY,
    0o600
  );
  try {
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
}

function collect({ baselinePath, candidatePath, outDir }) {
  const baseline = parseSnapshot(baselinePath);
  const candidate = parseSnapshot(candidatePath);
  const built = buildMeasurementReport({
    baseline: baseline.value,
    candidate: candidate.value,
    baselineBytes: baseline.bytes,
    candidateBytes: candidate.bytes,
    baselineRef: path.basename(baseline.resolved),
    candidateRef: path.basename(candidate.resolved)
  });

  const output = resolveOutputDirectory(outDir);
  fs.mkdirSync(output, { mode: 0o700 });

  // The report is the commit marker and is written last. If interrupted,
  // partial artifacts remain for inspection but cannot be evaluated as a run.
  for (const artifact of built.artifacts) {
    writeExclusive(output, artifact.filename, artifact.bytes);
  }
  const reportBytes = Buffer.from(JSON.stringify(built.report, null, 2) + "\n");
  writeExclusive(output, "quality-report.json", reportBytes);

  const result = {
    status: "EVIDENCE_COLLECTED",
    metricCount: built.report.metrics.length,
    artifactCount: built.artifacts.length,
    report: "quality-report.json",
    reportSha256: sha256(reportBytes),
    decision: "NOT_EVALUATED"
  };
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  return result;
}

function main(argv = process.argv) {
  const args = {};
  for (let index = 2; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!value || !["--baseline", "--candidate", "--out-dir"].includes(key) ||
        Object.hasOwn(args, key)) {
      process.stderr.write("Usage: node quality-gain/measurement.js --baseline <file> --candidate <file> --out-dir <new-dir>\n");
      return 64;
    }
    args[key] = value;
  }

  if (!args["--baseline"] || !args["--candidate"] || !args["--out-dir"]) {
    process.stderr.write("Usage: node quality-gain/measurement.js --baseline <file> --candidate <file> --out-dir <new-dir>\n");
    return 64;
  }

  try {
    collect({
      baselinePath: args["--baseline"],
      candidatePath: args["--candidate"],
      outDir: args["--out-dir"]
    });
    return 0;
  } catch (error) {
    process.stderr.write((error.code || "X18_MEASUREMENT_ERROR") + ": " + error.message + "\n");
    return 64;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = {
  median,
  parseSnapshot,
  validateSnapshot,
  validatePair,
  buildMeasurementReport,
  collect,
  main,
  sha256
};
