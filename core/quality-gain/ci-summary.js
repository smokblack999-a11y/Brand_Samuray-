"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function fail(message) { throw new Error(message); }

function parseTap(text) {
  if (typeof text !== "string" || text.length < 1 || text.length > 20 * 1024 * 1024) fail("TAP input is missing or too large");
  const totals = { passed: 0, failed: 0, skipped: 0, total: 0 };
  for (const key of Object.keys(totals)) {
    const label = ({ total: "tests", passed: "pass", failed: "fail", skipped: "skipped" })[key];
    const expression = new RegExp("^# " + label + " (\\d+)$", "gm");
    for (const match of text.matchAll(expression)) totals[key] += Number(match[1]);
  }
  if (totals.total < 1 || totals.passed + totals.failed + totals.skipped !== totals.total) {
    fail("TAP summary is incomplete or inconsistent");
  }
  return totals;
}

function evidenceHash(file) {
  if (!file) return null;
  try {
    const target = path.resolve(file);
    const st = fs.lstatSync(target);
    if (!st.isFile() || st.isSymbolicLink() || st.size < 1 || st.size > 10 * 1024 * 1024) return null;
    return crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex");
  } catch {
    return null;
  }
}

function createSummary({ tapPath, benchmarkPath, auditPath, output, env = process.env }) {
  const target = path.resolve(tapPath);
  const st = fs.lstatSync(target);
  if (!st.isFile() || st.isSymbolicLink() || st.size > 20 * 1024 * 1024) fail("TAP log must be a regular file under 20 MiB");
  const bytes = fs.readFileSync(target);
  const totals = parseTap(bytes.toString("utf8"));
  const conclusion = env.X18_TEST_STEP_OUTCOME;
  if (!["success", "failure", "cancelled"].includes(conclusion)) fail("X18_TEST_STEP_OUTCOME is missing or invalid");

  const testHash = crypto.createHash("sha256").update(bytes).digest("hex");
  const benchmarkHash = evidenceHash(benchmarkPath);
  const auditHash = evidenceHash(auditPath);
  const jobs = [
    { name: "core-unit-tests", conclusion, evidenceSha256: testHash },
    { name: "x18-evaluator-benchmark", conclusion: benchmarkHash ? "success" : "skipped", evidenceSha256: benchmarkHash },
    { name: "npm-dependency-audit", conclusion: auditHash ? "success" : "skipped", evidenceSha256: auditHash }
  ];

  const repo = env.GITHUB_REPOSITORY || "local/unknown";
  const runId = Number(env.GITHUB_RUN_ID || 1);
  const commitSha = env.GITHUB_SHA || "0000000000000000000000000000000000000000";
  if (!Number.isSafeInteger(runId) || runId <= 0 || !/^[a-f0-9]{40}$/.test(commitSha)) fail("GitHub run metadata is invalid");
  const summary = {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    sourceRef: "ci://github.com/" + repo + "/actions/runs/" + runId,
    runId,
    workflow: env.GITHUB_WORKFLOW || "SAMURAI Core CI",
    commitSha,
    runConclusion: conclusion,
    tests: totals,
    jobs
  };

  const out = path.resolve(output);
  if (fs.existsSync(out)) fail("Refusing to overwrite existing CI summary");
  if (fs.realpathSync(path.dirname(out)) !== path.dirname(out)) fail("Output parent contains symlink components");
  const data = Buffer.from(JSON.stringify(summary, null, 2) + "\n");
  const fd = fs.openSync(out, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  return summary;
}

function main(argv = process.argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 2) {
    const key = argv[i], value = argv[i + 1];
    if (!value || !["--tap", "--benchmark", "--audit", "--out"].includes(key) || Object.hasOwn(args, key)) return 64;
    args[key] = value;
  }
  if (!args["--tap"] || !args["--out"]) return 64;
  try {
    const result = createSummary({
      tapPath: args["--tap"],
      benchmarkPath: args["--benchmark"],
      auditPath: args["--audit"],
      output: args["--out"]
    });
    process.stdout.write(JSON.stringify({ status: "CI_EVIDENCE_CREATED", tests: result.tests, jobs: result.jobs }, null, 2) + "\n");
    return 0;
  } catch (error) {
    process.stderr.write("X18_CI_SUMMARY_ERROR: " + error.message + "\n");
    return 64;
  }
}
if (require.main === module) process.exitCode = main();
module.exports = { parseTap, evidenceHash, createSummary, main };
