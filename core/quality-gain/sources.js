"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DIMENSIONS } = require("./engine");

const FILES = Object.freeze([
  "ci-summary.json",
  "npm-audit.json",
  "benchmark.json",
  "maintainability.json",
  "commercial.json"
]);
const SHA = /^[a-f0-9]{64}$/;
const SOURCE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[A-Za-z0-9._:/-]{1,500}$/;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function hash(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function readJson(directory, filename) {
  const target = path.resolve(directory, filename);
  if (path.dirname(target) !== path.resolve(directory)) {
    fail("X18_SOURCE_PATH_UNSAFE", "Source file path escaped input directory");
  }
  let descriptor;
  try {
    const before = fs.lstatSync(target);
    if (!before.isFile() || before.isSymbolicLink() || before.size < 2 || before.size > 5 * 1024 * 1024) {
      fail("X18_SOURCE_FILE_UNSAFE", filename + " must be a regular file no larger than 5 MiB");
    }
    descriptor = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) {
      fail("X18_SOURCE_FILE_RACE", filename + " changed while opening");
    }
    const bytes = fs.readFileSync(descriptor);
    if (bytes.length > 5 * 1024 * 1024) fail("X18_SOURCE_SIZE_INVALID", filename + " exceeds 5 MiB");
    let value;
    try { value = JSON.parse(bytes.toString("utf8")); }
    catch { fail("X18_SOURCE_JSON_INVALID", filename + " is not valid JSON"); }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      fail("X18_SOURCE_SCHEMA_INVALID", filename + " must contain a JSON object");
    }
    return { value, bytes, sha256: hash(bytes), filename };
  } catch (error) {
    if (error && error.code && error.code.startsWith("X18_")) throw error;
    fail("X18_SOURCE_READ_FAILED", filename + " could not be read safely");
  } finally {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch {}
    }
  }
}

function timestamp(value, label) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString() !== value) {
    fail("X18_SOURCE_TIMESTAMP_INVALID", label + " must be an ISO-8601 UTC timestamp");
  }
  return value;
}

function sourceRef(value, label) {
  if (typeof value !== "string" || !SOURCE.test(value)) {
    fail("X18_SOURCE_REF_INVALID", label + " must be a safe URI");
  }
  return value;
}

function objectKeys(value, allowed, label) {
  if (Object.keys(value).some(key => !allowed.includes(key))) {
    fail("X18_SOURCE_FIELD_UNKNOWN", label + " contains unsupported fields");
  }
}

function positiveInteger(value, label, max = 1000000000) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > max) {
    fail("X18_SOURCE_NUMBER_INVALID", label + " must be a positive bounded integer");
  }
  return value;
}

function nonNegativeInteger(value, label, max = 1000000000) {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    fail("X18_SOURCE_NUMBER_INVALID", label + " must be a bounded non-negative integer");
  }
  return value;
}

function samples(value, label, { positive = false, max = 10000 } = {}) {
  if (!Array.isArray(value) || value.length < 1 || value.length > max ||
      value.some(x => typeof x !== "number" || !Number.isFinite(x) || x < 0 || (positive && x <= 0))) {
    fail("X18_SOURCE_SAMPLES_INVALID", label + " must contain 1.." + max + " finite " + (positive ? "positive" : "non-negative") + " values");
  }
  return [...value];
}

function adaptCi(ci) {
  objectKeys(ci, ["schemaVersion", "capturedAt", "sourceRef", "runId", "workflow", "commitSha", "runConclusion", "tests", "jobs"], "ci-summary");
  timestamp(ci.capturedAt, "ci-summary.capturedAt");
  sourceRef(ci.sourceRef, "ci-summary.sourceRef");
  positiveInteger(ci.runId, "ci-summary.runId");
  if (typeof ci.workflow !== "string" || !ci.workflow.trim() || ci.workflow.length > 200 ||
      typeof ci.commitSha !== "string" || !/^[a-f0-9]{40}$/.test(ci.commitSha) ||
      !["success", "failure", "cancelled"].includes(ci.runConclusion)) {
    fail("X18_CI_METADATA_INVALID", "CI workflow, commit SHA or conclusion is invalid");
  }
  if (ci.schemaVersion !== 1 || !ci.tests || typeof ci.tests !== "object" || Array.isArray(ci.tests)) {
    fail("X18_CI_SCHEMA_INVALID", "CI summary schema is invalid");
  }
  objectKeys(ci.tests, ["passed", "failed", "skipped", "total"], "ci-summary.tests");
  const passed = nonNegativeInteger(ci.tests.passed, "tests.passed");
  const failed = nonNegativeInteger(ci.tests.failed, "tests.failed");
  const skipped = nonNegativeInteger(ci.tests.skipped, "tests.skipped");
  const total = positiveInteger(ci.tests.total, "tests.total");
  if (passed + failed + skipped !== total) fail("X18_CI_TEST_TOTALS_INVALID", "CI test totals do not add up");
  if (!Array.isArray(ci.jobs) || ci.jobs.length < 1 || ci.jobs.length > 100) {
    fail("X18_CI_JOBS_INVALID", "CI summary requires 1..100 jobs");
  }
  let successful = 0;
  let evidenceJobs = 0;
  for (const job of ci.jobs) {
    if (!job || typeof job !== "object" || Array.isArray(job)) fail("X18_CI_JOB_INVALID", "CI job entry is invalid");
    objectKeys(job, ["name", "conclusion", "evidenceSha256"], "ci-summary.job");
    if (typeof job.name !== "string" || !job.name.trim() || job.name.length > 160 ||
        !["success", "failure", "cancelled", "skipped"].includes(job.conclusion) ||
        (job.evidenceSha256 !== undefined && job.evidenceSha256 !== null &&
         (typeof job.evidenceSha256 !== "string" || !SHA.test(job.evidenceSha256)))) {
      fail("X18_CI_JOB_INVALID", "CI job evidence is incomplete");
    }
    if (job.conclusion === "success") successful += 1;
    if (typeof job.evidenceSha256 === "string" && SHA.test(job.evidenceSha256)) evidenceJobs += 1;
  }
  const denominator = passed + failed;
  if (denominator < 1) fail("X18_CI_TESTS_MISSING", "CI summary must include executed tests");
  return {
    reliability: successful / ci.jobs.length,
    correctness: passed / denominator,
    observability: evidenceJobs / ci.jobs.length,
    raw: { passed, failed, skipped, total, jobs: ci.jobs.length, successfulJobs: successful, evidenceJobs }
  };
}

function adaptAudit(audit) {
  if (audit.schemaVersion !== undefined && ![1, 2].includes(audit.schemaVersion)) {
    fail("X18_AUDIT_SCHEMA_INVALID", "Unsupported npm audit schema version");
  }
  if (!audit.metadata || typeof audit.metadata !== "object" ||
      !audit.metadata.dependencies || typeof audit.metadata.dependencies !== "object" ||
      !audit.metadata.vulnerabilities || typeof audit.metadata.vulnerabilities !== "object") {
    fail("X18_AUDIT_SCHEMA_INVALID", "npm audit metadata is missing");
  }
  const dependencies = positiveInteger(audit.metadata.dependencies.total, "audit.dependencies.total");
  const levels = ["info", "low", "moderate", "high", "critical"];
  const counts = {};
  let weighted = 0;
  for (const [level, weight] of [["info", 0.5], ["low", 1], ["moderate", 2], ["high", 4], ["critical", 8]]) {
    counts[level] = nonNegativeInteger(audit.metadata.vulnerabilities[level] ?? 0, "audit.vulnerabilities." + level);
    weighted += counts[level] * weight;
  }
  const score = 1 / (1 + weighted);
  return { score, dependencies, vulnerabilities: counts, weightedVulnerabilityCount: weighted };
}

function adaptBenchmark(benchmark) {
  objectKeys(benchmark, ["schemaVersion", "benchmarkName", "capturedAt", "sourceRef", "commitSha", "warmupIterations", "iterations", "workload", "samplesMs"], "benchmark");
  if (benchmark.schemaVersion !== 1 || benchmark.benchmarkName !== "x18-evaluator-v1") {
    fail("X18_BENCHMARK_SCHEMA_INVALID", "Unsupported benchmark schema or benchmark name");
  }
  timestamp(benchmark.capturedAt, "benchmark.capturedAt");
  sourceRef(benchmark.sourceRef, "benchmark.sourceRef");
  if (typeof benchmark.commitSha !== "string" || !/^[a-f0-9]{40}$/.test(benchmark.commitSha)) {
    fail("X18_BENCHMARK_COMMIT_INVALID", "Benchmark must be pinned to a 40-character commit SHA");
  }
  positiveInteger(benchmark.warmupIterations, "benchmark.warmupIterations", 1000);
  const iterations = positiveInteger(benchmark.iterations, "benchmark.iterations", 10000);
  if (benchmark.workload !== undefined && (!benchmark.workload || benchmark.workload.metricCount !== 100 ||
      !Array.isArray(benchmark.workload.dimensions) || benchmark.workload.dimensions.length !== DIMENSIONS.length ||
      benchmark.workload.dimensions.some((value, index) => value !== DIMENSIONS[index]))) {
    fail("X18_BENCHMARK_WORKLOAD_INVALID", "Benchmark workload metadata does not match the X18 evaluator workload");
  }
  const values = samples(benchmark.samplesMs, "benchmark.samplesMs", { positive: true, max: 1000 });
  if (values.length !== iterations) fail("X18_BENCHMARK_SAMPLE_COUNT_INVALID", "Benchmark iteration count does not match samples");
  return values;
}

function adaptMaintainability(report) {
  objectKeys(report, ["schemaVersion", "capturedAt", "sourceRef", "commitSha", "tool", "filesScanned", "diagnostics"], "maintainability");
  if (report.schemaVersion !== 1 || typeof report.commitSha !== "string" || !/^[a-f0-9]{40}$/.test(report.commitSha) ||
      typeof report.tool !== "string" || !report.tool.trim() || report.tool.length > 120) {
    fail("X18_MAINTAINABILITY_SCHEMA_INVALID", "Maintainability report schema/tool is invalid");
  }
  timestamp(report.capturedAt, "maintainability.capturedAt");
  sourceRef(report.sourceRef, "maintainability.sourceRef");
  const files = positiveInteger(report.filesScanned, "maintainability.filesScanned");
  const diagnostics = nonNegativeInteger(report.diagnostics, "maintainability.diagnostics");
  return { score: 1 / (1 + diagnostics / files), filesScanned: files, diagnostics, tool: report.tool };
}

function adaptCommercial(report) {
  objectKeys(report, ["schemaVersion", "capturedAt", "sourceRef", "system", "currency", "attributionWindowDays", "qualifiedLeadCount", "revenuePerQualifiedLeadSamples"], "commercial");
  if (report.schemaVersion !== 1 || typeof report.system !== "string" || !report.system.trim() ||
      report.system.length > 120 || report.currency !== "KZT") {
    fail("X18_COMMERCIAL_SCHEMA_INVALID", "Commercial evidence requires a named source system and KZT currency");
  }
  timestamp(report.capturedAt, "commercial.capturedAt");
  sourceRef(report.sourceRef, "commercial.sourceRef");
  positiveInteger(report.attributionWindowDays, "commercial.attributionWindowDays", 3650);
  positiveInteger(report.qualifiedLeadCount, "commercial.qualifiedLeadCount");
  const values = samples(report.revenuePerQualifiedLeadSamples, "commercial.revenuePerQualifiedLeadSamples", { positive: false, max: 10000 });
  if (values.some(value => !Number.isSafeInteger(value) || value > 1000000000000)) {
    fail("X18_COMMERCIAL_REVENUE_INVALID", "Commercial revenue samples must be bounded whole KZT amounts");
  }
  if (values.length > report.qualifiedLeadCount) fail("X18_COMMERCIAL_SAMPLE_COUNT_INVALID", "Revenue sample count cannot exceed qualified lead count");
  return values;
}

function buildSnapshot(inputDirectory) {
  if (typeof inputDirectory !== "string" || !inputDirectory.trim()) fail("X18_SOURCE_DIR_REQUIRED", "Input directory is required");
  const directory = path.resolve(inputDirectory);
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(directory) !== directory) {
    fail("X18_SOURCE_DIR_UNSAFE", "Input directory must be a real non-symlink directory");
  }
  const files = Object.fromEntries(FILES.map(name => [name, readJson(directory, name)]));
  const ci = files["ci-summary.json"].value;
  const audit = files["npm-audit.json"].value;
  const benchmark = files["benchmark.json"].value;
  const maintainability = files["maintainability.json"].value;
  const commercial = files["commercial.json"].value;

  const ciMetrics = adaptCi(ci);
  const auditMetric = adaptAudit(audit);
  const benchmarkSamples = adaptBenchmark(benchmark);
  if (benchmark.commitSha !== ci.commitSha) fail("X18_SOURCE_COMMIT_MISMATCH", "Benchmark and CI evidence must reference the same commit");
  const maintainabilityMetric = adaptMaintainability(maintainability);
  if (maintainability.commitSha !== ci.commitSha) fail("X18_SOURCE_COMMIT_MISMATCH", "Maintainability and CI evidence must reference the same commit");
  const commercialSamples = adaptCommercial(commercial);

  const capturedAt = [ci.capturedAt, benchmark.capturedAt, maintainability.capturedAt, commercial.capturedAt]
    .map(value => timestamp(value, "source capturedAt")).sort().at(-1);
  const sourceEvidence = FILES.map(name => ({
    artifact: name,
    sha256: files[name].sha256,
    byteLength: files[name].bytes.length
  }));
  const metrics = [
    { id: "security.dependency-audit-health", dimension: "security", direction: "higher", unit: "score", samples: [auditMetric.score] },
    { id: "reliability.ci-job-success-rate", dimension: "reliability", direction: "higher", unit: "ratio", samples: [ciMetrics.reliability] },
    { id: "correctness.test-pass-rate", dimension: "correctness", direction: "higher", unit: "ratio", samples: [ciMetrics.correctness] },
    { id: "performance.x18-evaluator-latency", dimension: "performance", direction: "lower", unit: "ms", samples: benchmarkSamples },
    { id: "maintainability.static-analysis-health", dimension: "maintainability", direction: "higher", unit: "score", samples: [maintainabilityMetric.score] },
    { id: "observability.job-evidence-coverage", dimension: "observability", direction: "higher", unit: "ratio", samples: [ciMetrics.observability] },
    { id: "commercial.revenue-per-qualified-lead", dimension: "commercial", direction: "higher", unit: "KZT/lead", samples: commercialSamples }
  ];
  const commitSha = ci.commitSha;
  return {
    schemaVersion: 1,
    capturedAt,
    sourceRef: "x18-snapshot://" + commitSha + "/" + ci.runId,
    sourceEvidence,
    metrics
  };
}

function writeSnapshot({ inputDir, output }) {
  const snapshot = buildSnapshot(inputDir);
  if (typeof output !== "string" || !output.trim()) fail("X18_SOURCE_OUTPUT_REQUIRED", "Output path is required");
  const target = path.resolve(output);
  if (fs.existsSync(target)) fail("X18_SOURCE_OUTPUT_EXISTS", "Refusing to overwrite an existing snapshot");
  const parent = path.dirname(target);
  if (fs.realpathSync(parent) !== parent) fail("X18_SOURCE_OUTPUT_UNSAFE", "Output parent contains symlink components");
  const bytes = Buffer.from(JSON.stringify(snapshot, null, 2) + "\n");
  const fd = fs.openSync(target, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  return { status: "SNAPSHOT_CREATED", output: target, metrics: snapshot.metrics.length, sourceArtifacts: snapshot.sourceEvidence.length, sha256: hash(bytes) };
}

function main(argv = process.argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 2) {
    const key = argv[i], value = argv[i + 1];
    if (!value || !["--input-dir", "--out"].includes(key) || Object.hasOwn(args, key)) return 64;
    args[key] = value;
  }
  if (!args["--input-dir"] || !args["--out"]) return 64;
  try {
    const result = writeSnapshot({ inputDir: args["--input-dir"], output: args["--out"] });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return 0;
  } catch (error) {
    process.stderr.write((error.code || "X18_SOURCE_ERROR") + ": " + error.message + "\n");
    return 64;
  }
}

if (require.main === module) process.exitCode = main();
module.exports = { FILES, hash, readJson, adaptCi, adaptAudit, adaptBenchmark, adaptMaintainability, adaptCommercial, buildSnapshot, writeSnapshot, main };
