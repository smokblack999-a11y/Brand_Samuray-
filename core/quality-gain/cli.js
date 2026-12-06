"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { evaluateQualityGain } = require("./engine");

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

function main(argv = process.argv) {
  if (argv.length !== 3) {
    process.stderr.write("Usage: npm run quality-gate -- <report.json>\n");
    return EXIT.INVALID;
  }
  try {
    const input = readReport(argv[2]);
    const report = evaluateQualityGain(input);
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

module.exports = { main, readReport, EXIT };
