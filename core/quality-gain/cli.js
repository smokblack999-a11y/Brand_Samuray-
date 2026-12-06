"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { evaluateQualityGain, verifyEvidenceArtifact } = require("./engine");

const MAX_REPORT_BYTES = 1024 * 1024;
const EXIT = Object.freeze({ ACCEPT: 0, HOLD: 2, REJECT: 3, INVALID: 64 });

function readReport(file) {
  if (typeof file !== "string" || !file.trim()) {
    const error = new Error("A report file path is required");
    error.code = "QUALITY_REPORT_PATH_REQUIRED";
    throw error;
  }
  const resolved = path.resolve(file);
  const noFollow = typeof fs.constants.O_NOFOLLOW === "number" ? fs.constants.O_NOFOLLOW : 0;
  let fd;
  try {
    const before = fs.lstatSync(resolved);
    if (before.isSymbolicLink() || !before.isFile()) {
      const error = new Error("Report must be a regular non-symlink file");
      error.code = "QUALITY_REPORT_FILE_UNSAFE";
      throw error;
    }
    if (before.size <= 0 || before.size > MAX_REPORT_BYTES) {
      const error = new Error("Report is empty or exceeds the 1 MiB limit");
      error.code = "QUALITY_REPORT_SIZE_INVALID";
      throw error;
    }
    fd = fs.openSync(resolved, fs.constants.O_RDONLY | noFollow);
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) {
      const error = new Error("Report file changed during safe open");
      error.code = "QUALITY_REPORT_FILE_RACE";
      throw error;
    }
    const raw = fs.readFileSync(fd, "utf8");
    if (Buffer.byteLength(raw, "utf8") > MAX_REPORT_BYTES) {
      const error = new Error("Report exceeds the 1 MiB limit");
      error.code = "QUALITY_REPORT_SIZE_INVALID";
      throw error;
    }
    return JSON.parse(raw);
  } catch (error) {
    if (error && error.code && error.code.startsWith("QUALITY_")) throw error;
    const safe = new Error("Quality report could not be read or parsed safely");
    safe.code = "QUALITY_REPORT_READ_FAILED";
    throw safe;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}


function verifyEvidenceFiles(input, reportPath) {
  if (!input || !Array.isArray(input.metrics) || !input.evidenceFiles ||
      typeof input.evidenceFiles !== "object" || Array.isArray(input.evidenceFiles)) {
    const error = new Error("Report requires metrics and evidenceFiles mapping");
    error.code = "QUALITY_EVIDENCE_FILES_REQUIRED";
    throw error;
  }
  const ids = input.metrics.map(metric => metric && metric.id);
  const files = input.evidenceFiles;
  if (Object.keys(files).length !== ids.length || ids.some(id => typeof id !== "string" || !Object.hasOwn(files, id))) {
    const error = new Error("Every metric must map to exactly one local evidence file");
    error.code = "QUALITY_EVIDENCE_FILES_INCOMPLETE";
    throw error;
  }
  const directory = path.dirname(path.resolve(reportPath));
  const used = new Set();
  const noFollow = typeof fs.constants.O_NOFOLLOW === "number" ? fs.constants.O_NOFOLLOW : 0;
  for (const metric of input.metrics) {
    const name = files[metric.id];
    if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name) || name === "." || name === ".." || used.has(name)) {
      const error = new Error("Evidence filenames must be unique safe basenames");
      error.code = "QUALITY_EVIDENCE_FILENAME_UNSAFE";
      throw error;
    }
    used.add(name);
    const file = path.join(directory, name);
    let fd;
    try {
      const before = fs.lstatSync(file);
      if (before.isSymbolicLink() || !before.isFile()) {
        const error = new Error("Evidence must be a regular non-symlink file");
        error.code = "QUALITY_EVIDENCE_FILE_UNSAFE";
        throw error;
      }
      if (before.size < 1 || before.size > 5 * 1024 * 1024) {
        const error = new Error("Evidence is empty or exceeds 5 MiB");
        error.code = "QUALITY_EVIDENCE_SIZE_INVALID";
        throw error;
      }
      fd = fs.openSync(file, fs.constants.O_RDONLY | noFollow);
      const opened = fs.fstatSync(fd);
      if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) {
        const error = new Error("Evidence changed during safe open");
        error.code = "QUALITY_EVIDENCE_FILE_RACE";
        throw error;
      }
      verifyEvidenceArtifact({ content: fs.readFileSync(fd), expectedHash: metric.evidenceHash, maxBytes: 5 * 1024 * 1024 });
    } catch (error) {
      if (error && error.code && error.code.startsWith("QUALITY_")) throw error;
      const safe = new Error("Evidence artifact could not be read safely");
      safe.code = "QUALITY_EVIDENCE_READ_FAILED";
      throw safe;
    } finally {
      if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    }
  }
}

function main(argv = process.argv) {
  if (argv.length !== 3) {
    process.stderr.write("Usage: npm run quality-gate -- <report.json>\n");
    return EXIT.INVALID;
  }
  try {
    const input = readReport(argv[2]);
    const allowed = new Set(["schemaVersion", "metrics", "targetUplift", "evidenceFiles", "measurement"]);
    if (Object.keys(input).some(key => !allowed.has(key))) {
      const error = new Error("Unsupported top-level report field");
      error.code = "QUALITY_REPORT_FIELD_UNKNOWN";
      throw error;
    }
    if (input.schemaVersion !== undefined && input.schemaVersion !== 1) {\n      const error = new Error("Unsupported report schemaVersion");\n      error.code = "QUALITY_REPORT_SCHEMA_INVALID";\n      throw error;\n    }\n    if (input.measurement !== undefined) {\n      const meta = input.measurement;\n      const required = ["method", "baselineCapturedAt", "candidateCapturedAt", "baselineSourceRef", "candidateSourceRef", "baselineSnapshotSha256", "candidateSnapshotSha256"];\n      if (!meta || typeof meta !== "object" || Array.isArray(meta) || Object.keys(meta).length !== required.length ||\n          required.some(key => !Object.hasOwn(meta, key)) || meta.method !== "median-of-raw-samples" ||\n          !/^[a-f0-9]{64}$/.test(meta.baselineSnapshotSha256) || !/^[a-f0-9]{64}$/.test(meta.candidateSnapshotSha256) ||\n          typeof meta.baselineSourceRef !== "string" || typeof meta.candidateSourceRef !== "string" ||\n          !Number.isFinite(Date.parse(meta.baselineCapturedAt)) || !Number.isFinite(Date.parse(meta.candidateCapturedAt))) {\n        const error = new Error("Measurement metadata is invalid");\n        error.code = "QUALITY_MEASUREMENT_METADATA_INVALID";\n        throw error;\n      }\n    }\n    const evaluated = evaluateQualityGain({ metrics: input.metrics, targetUplift: input.targetUplift });
    verifyEvidenceFiles(input, argv[2]);
    const report = {
      ...evaluated,
      evidence: {
        ...evaluated.evidence,
        localArtifactVerification: "VERIFIED",
        verifiedArtifactCount: input.metrics.length
      }
    };
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    if (report.decision === "ACCEPT") return EXIT.ACCEPT;
    if (report.decision === "HOLD") return EXIT.HOLD;
    return EXIT.REJECT;
  } catch (error) {
    process.stderr.write((error.code || "QUALITY_GATE_ERROR") + ": " + error.message + "\n");
    return EXIT.INVALID;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = { main, readReport, verifyEvidenceFiles, EXIT };
