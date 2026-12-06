"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const TOOL = "SAMURAI Static Maintainability Analyzer v1.0.0";
const EXCLUDED_DIRS = new Set([".git", "node_modules", "coverage", "dist", "build", "vendor", "data"]);
const EXTENSIONS = new Set([".js", ".cjs", ".mjs"]);
const MAX_FILES = 5000;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_LINE_LENGTH = 180;
const MAX_FILE_LINES = 800;
const SHA = /^[a-f0-9]{40}$/;
const SOURCE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[A-Za-z0-9._:/-]{1,500}$/;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function hash(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function assertRealDirectory(directory) {
  const resolved = path.resolve(directory);
  let stat;
  try { stat = fs.lstatSync(resolved); }
  catch { fail("X18_MAINTAINABILITY_ROOT_INVALID", "Analysis root does not exist"); }
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(resolved) !== resolved) {
    fail("X18_MAINTAINABILITY_ROOT_UNSAFE", "Analysis root must be a real non-symlink directory");
  }
  return resolved;
}

function listSourceFiles(root) {
  const files = [];
  const stack = [root];
  while (stack.length) {
    const directory = stack.pop();
    const entries = fs.readdirSync(directory, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const target = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRS.has(entry.name) && !entry.name.startsWith(".")) stack.push(target);
        continue;
      }
      if (!entry.isFile() || !EXTENSIONS.has(path.extname(entry.name))) continue;
      const stat = fs.lstatSync(target);
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      if (stat.size > MAX_FILE_BYTES) fail("X18_MAINTAINABILITY_FILE_TOO_LARGE", "A source file exceeds the 1 MiB analysis limit");
      files.push(target);
      if (files.length > MAX_FILES) fail("X18_MAINTAINABILITY_FILE_LIMIT", "Source file count exceeds the 5000-file limit");
    }
  }
  return files.sort();
}

function readRegularFile(filename) {
  let descriptor;
  try {
    const before = fs.lstatSync(filename);
    if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_FILE_BYTES) {
      fail("X18_MAINTAINABILITY_FILE_UNSAFE", "Source path is not a bounded regular file");
    }
    descriptor = fs.openSync(filename, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) {
      fail("X18_MAINTAINABILITY_FILE_RACE", "Source file changed while opening");
    }
    const bytes = fs.readFileSync(descriptor);
    if (bytes.length > MAX_FILE_BYTES) fail("X18_MAINTAINABILITY_FILE_TOO_LARGE", "Source file exceeds the analysis limit");
    return bytes.toString("utf8");
  } finally {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch {}
    }
  }
}

function scanText(text) {
  const lines = text.split(/\r?\n/);
  const counts = {
    deferredWorkMarkers: 0,
    overlongLines: 0,
    oversizedFiles: 0
  };

  for (const line of lines) {
    if (line.length > MAX_LINE_LENGTH) counts.overlongLines += 1;
    if (/(?:^|\s)(?:\/\/|\/\*|\*|#)\s*(?:TODO|FIXME|HACK|XXX)\b/i.test(line)) {
      counts.deferredWorkMarkers += 1;
    }
  }
  if (lines.length > MAX_FILE_LINES) counts.oversizedFiles = 1;

  return {
    counts,
    diagnostics: counts.deferredWorkMarkers + counts.overlongLines + counts.oversizedFiles
  };
}

function analyze({ root, commitSha, sourceRef, capturedAt = new Date().toISOString() }) {
  if (typeof commitSha !== "string" || !SHA.test(commitSha)) {
    fail("X18_MAINTAINABILITY_COMMIT_INVALID", "A real 40-character commit SHA is required");
  }
  if (typeof sourceRef !== "string" || !SOURCE.test(sourceRef)) {
    fail("X18_MAINTAINABILITY_SOURCE_INVALID", "A valid static-analysis source reference is required");
  }
  if (typeof capturedAt !== "string" || !Number.isFinite(Date.parse(capturedAt)) ||
      new Date(capturedAt).toISOString() !== capturedAt) {
    fail("X18_MAINTAINABILITY_TIMESTAMP_INVALID", "capturedAt must be an ISO-8601 UTC timestamp");
  }

  const directory = assertRealDirectory(root);
  const files = listSourceFiles(directory);
  if (files.length < 1) fail("X18_MAINTAINABILITY_EMPTY", "No JavaScript source files were found");

  let totalBytes = 0;
  let diagnostics = 0;
  const ruleCounts = { deferredWorkMarkers: 0, overlongLines: 0, oversizedFiles: 0 };

  for (const filename of files) {
    const text = readRegularFile(filename);
    totalBytes += Buffer.byteLength(text, "utf8");
    if (totalBytes > MAX_TOTAL_BYTES) fail("X18_MAINTAINABILITY_TOTAL_SIZE", "Total source size exceeds the 20 MiB analysis limit");
    const result = scanText(text);
    diagnostics += result.diagnostics;
    for (const [rule, count] of Object.entries(result.counts)) ruleCounts[rule] += count;
  }

  return {
    schemaVersion: 1,
    capturedAt,
    sourceRef,
    commitSha,
    tool: TOOL,
    filesScanned: files.length,
    diagnostics,
    ruleCounts,
    sourceBytes: totalBytes
  };
}

function writeReport({ root, output, commitSha, sourceRef, capturedAt }) {
  if (typeof output !== "string" || !output.trim()) fail("X18_MAINTAINABILITY_OUTPUT_REQUIRED", "Output path is required");
  const report = analyze({ root, commitSha, sourceRef, capturedAt });
  const target = path.resolve(output);
  const parent = path.dirname(target);
  if (fs.realpathSync(parent) !== parent) fail("X18_MAINTAINABILITY_OUTPUT_UNSAFE", "Output parent contains symlink components");
  const bytes = Buffer.from(JSON.stringify({
    schemaVersion: report.schemaVersion,
    capturedAt: report.capturedAt,
    sourceRef: report.sourceRef,
    commitSha: report.commitSha,
    tool: report.tool,
    filesScanned: report.filesScanned,
    diagnostics: report.diagnostics
  }, null, 2) + "\n");
  const descriptor = fs.openSync(target, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
  try {
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  return {
    status: "MAINTAINABILITY_EVIDENCE_CREATED",
    output: target,
    sha256: hash(bytes),
    filesScanned: report.filesScanned,
    diagnostics: report.diagnostics,
    ruleCounts: report.ruleCounts,
    sourceBytes: report.sourceBytes,
    tool: report.tool
  };
}

function parseArgs(argv) {
  const args = {};
  const allowed = new Set(["--root", "--out", "--commit", "--source-ref"]);
  for (let i = 2; i < argv.length; i += 2) {
    const key = argv[i], value = argv[i + 1];
    if (!value || !allowed.has(key) || Object.hasOwn(args, key)) {
      fail("X18_MAINTAINABILITY_ARGS_INVALID", "Invalid or duplicate command-line argument");
    }
    args[key] = value;
  }
  for (const key of allowed) {
    if (!args[key]) fail("X18_MAINTAINABILITY_ARGS_REQUIRED", "Missing required argument " + key);
  }
  return args;
}

function main(argv = process.argv) {
  try {
    const args = parseArgs(argv);
    const result = writeReport({
      root: args["--root"],
      output: args["--out"],
      commitSha: args["--commit"],
      sourceRef: args["--source-ref"]
    });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return 0;
  } catch (error) {
    process.stderr.write((error.code || "X18_MAINTAINABILITY_ERROR") + ": " + error.message + "\n");
    return 64;
  }
}

if (require.main === module) process.exitCode = main();
module.exports = { TOOL, analyze, listSourceFiles, scanText, writeReport, main };
