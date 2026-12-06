"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { evaluateQualityGain, verifyEvidenceArtifact } = require("./engine");

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}
function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}
function readRegularFile(file, maxBytes) {
  const directory = path.dirname(path.resolve(file));
  try {
    if (fs.realpathSync(directory) !== directory) fail("QUALITY_PROVENANCE_DIRECTORY_UNSAFE", "Input directory must not contain symlink components");
  } catch (error) {
    if (error && error.code && error.code.startsWith("QUALITY_")) throw error;
    fail("QUALITY_PROVENANCE_DIRECTORY_UNSAFE", "Input directory could not be resolved safely");
  }
  const noFollow = typeof fs.constants.O_NOFOLLOW === "number" ? fs.constants.O_NOFOLLOW : 0;
  let fd;
  try {
    const before = fs.lstatSync(file);
    if (before.isSymbolicLink() || !before.isFile()) fail("QUALITY_PROVENANCE_FILE_UNSAFE", "Input must be a regular non-symlink file");
    if (before.size < 1 || before.size > maxBytes) fail("QUALITY_PROVENANCE_SIZE_INVALID", "Input is empty or exceeds its size limit");
    fd = fs.openSync(file, fs.constants.O_RDONLY | noFollow);
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) fail("QUALITY_PROVENANCE_FILE_RACE", "Input changed during safe open");
    const bytes = fs.readFileSync(fd);
    if (bytes.length < 1 || bytes.length > maxBytes) fail("QUALITY_PROVENANCE_SIZE_INVALID", "Input exceeds its size limit");
    return bytes;
  } catch (error) {
    if (error && error.code && error.code.startsWith("QUALITY_")) throw error;
    fail("QUALITY_PROVENANCE_READ_FAILED", "Could not safely read provenance input");
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
  }
}
function safeContext(value, fallback) {
  return typeof value === "string" && value.length > 0 && value.length <= 512 ? value : fallback;
}
function buildProvenance({ reportPath, repository, commit, workflow, runId, runAttempt } = {}) {
  if (typeof reportPath !== "string" || !reportPath.trim()) fail("QUALITY_PROVENANCE_REPORT_REQUIRED", "Report path is required");
  const resolved = path.resolve(reportPath);
  const reportBytes = readRegularFile(resolved, 1024 * 1024);
  let report;
  try { report = JSON.parse(reportBytes.toString("utf8")); }
  catch { fail("QUALITY_PROVENANCE_REPORT_INVALID", "Report JSON could not be parsed"); }
  if (!report || !Array.isArray(report.metrics) || !report.evidenceFiles || typeof report.evidenceFiles !== "object" || Array.isArray(report.evidenceFiles)) {
    fail("QUALITY_PROVENANCE_REPORT_INVALID", "Report requires metrics and evidenceFiles");
  }
  const evaluated = evaluateQualityGain({ metrics: report.metrics, targetUplift: report.targetUplift });
  const ids = report.metrics.map(metric => metric.id);
  const mapping = report.evidenceFiles;
  if (Object.keys(mapping).length !== ids.length || ids.some(id => typeof id !== "string" || !Object.hasOwn(mapping, id))) {
    fail("QUALITY_EVIDENCE_FILES_INCOMPLETE", "Every metric must map to exactly one evidence artifact");
  }
  const directory = path.dirname(resolved);
  const used = new Set();
  const artifacts = report.metrics.map(metric => {
    const filename = mapping[metric.id];
    if (typeof filename !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(filename) ||
        filename === "." || filename === ".." || used.has(filename)) {
      fail("QUALITY_EVIDENCE_FILENAME_UNSAFE", "Evidence filenames must be unique safe basenames");
    }
    used.add(filename);
    const bytes = readRegularFile(path.join(directory, filename), 5 * 1024 * 1024);
    const checked = verifyEvidenceArtifact({ content: bytes, expectedHash: metric.evidenceHash, maxBytes: 5 * 1024 * 1024 });
    return {
      metricId: metric.id,
      dimension: metric.dimension,
      filename,
      sha256: checked.sha256,
      byteLength: checked.byteLength,
      evidenceRef: metric.evidenceRef,
      sampleCount: metric.sampleCount,
      observedAt: metric.observedAt
    };
  }).sort((a,b) => a.metricId.localeCompare(b.metricId));
  return Object.freeze({
    schemaVersion: 1,
    kind: "SAMURAI_X18_QUALITY_EVIDENCE_PROVENANCE",
    generatedAt: new Date().toISOString(),
    source: Object.freeze({
      repository: safeContext(repository, "unknown"),
      commit: safeContext(commit, "unknown"),
      workflow: safeContext(workflow, "manual-or-local"),
      runId: safeContext(runId, "unknown"),
      runAttempt: safeContext(runAttempt, "unknown")
    }),
    decision: evaluated.decision,
    targetUplift: evaluated.targetUplift,
    evaluator: evaluated.evaluator,
    report: Object.freeze({
      filename: path.basename(resolved),
      sha256: sha256(reportBytes),
      byteLength: reportBytes.length
    }),
    artifacts: Object.freeze(artifacts)
  });
}
function main(argv = process.argv, env = process.env) {
  if (argv.length !== 4 || argv[2] !== "--report" || !argv[3]) {
    process.stderr.write("Usage: node quality-gain/provenance.js --report <report.json>\n");
    return 64;
  }
  try {
    const manifest = buildProvenance({
      reportPath: argv[3],
      repository: env.GITHUB_REPOSITORY,
      commit: env.GITHUB_SHA,
      workflow: env.GITHUB_WORKFLOW_REF,
      runId: env.GITHUB_RUN_ID,
      runAttempt: env.GITHUB_RUN_ATTEMPT
    });
    const output = path.join(env.RUNNER_TEMP || path.dirname(path.resolve(argv[3])), "samurai-x18-provenance.json");
    const temporary = output + ".tmp-" + crypto.randomBytes(8).toString("hex");
    const fd = fs.openSync(temporary, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(manifest, null, 2) + "\n");
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    try { fs.linkSync(temporary, output); }
    finally { try { fs.unlinkSync(temporary); } catch {} }
    process.stdout.write(JSON.stringify({ output, decision: manifest.decision, artifacts: manifest.artifacts.length, reportSha256: manifest.report.sha256 }) + "\n");
    return 0;
  } catch (error) {
    process.stderr.write((error.code || "QUALITY_PROVENANCE_ERROR") + ": " + error.message + "\n");
    return 64;
  }
}
if (require.main === module) process.exitCode = main();
module.exports = { buildProvenance, readRegularFile, sha256, main };
