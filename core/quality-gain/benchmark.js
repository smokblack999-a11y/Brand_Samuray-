"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const crypto = require("node:crypto");
const { evaluateQualityGain, DIMENSIONS } = require("./engine");

const RUNS = 30;
const WARMUP = 5;
function getCommit() { return process.env.GITHUB_SHA || process.env.SAMURAI_COMMIT_SHA || ""; }

function buildWorkload() {
  return Array.from({ length: 100 }, (_, index) => {
    const dimension = DIMENSIONS[index % DIMENSIONS.length];
    const direction = dimension === "performance" ? "lower" : "higher";
    const value = 100 + (index % 17);
    return {
      id: "benchmark.metric." + index,
      dimension,
      baseline: value,
      candidate: direction === "lower" ? value * 0.95 : value * 1.05,
      direction,
      weight: 1,
      unit: "unit",
      sampleCount: 100,
      evidenceRef: "benchmark://local/metric/" + index,
      evidenceHash: "a".repeat(64),
      observedAt: "2026-12-01T00:00:00.000Z"
    };
  });
}

function runBenchmark() {
  const commit = getCommit();
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error("A real 40-character commit SHA is required (GITHUB_SHA or SAMURAI_COMMIT_SHA)");
  const workload = buildWorkload();
  for (let i = 0; i < WARMUP; i++) evaluateQualityGain({ metrics: workload });
  const samplesMs = [];
  for (let i = 0; i < RUNS; i++) {
    const start = performance.now();
    evaluateQualityGain({ metrics: workload });
    const elapsed = performance.now() - start;
    if (!Number.isFinite(elapsed) || elapsed <= 0) throw new Error("Invalid monotonic benchmark duration");
    samplesMs.push(Number(elapsed.toFixed(6)));
  }
  return {
    schemaVersion: 1,
    benchmarkName: "x18-evaluator-v1",
    capturedAt: new Date().toISOString(),
    sourceRef: "benchmark://samurai-x18/" + commit,
    commitSha: commit,
    warmupIterations: WARMUP,
    iterations: RUNS,
    workload: { metricCount: workload.length, dimensions: DIMENSIONS },
    samplesMs
  };
}

function write(output) {
  if (typeof output !== "string" || !output.trim()) throw new Error("Output path is required");
  const target = path.resolve(output);
  if (fs.existsSync(target)) throw new Error("Refusing to overwrite existing benchmark output");
  const parent = path.dirname(target);
  if (fs.realpathSync(parent) !== parent) throw new Error("Output parent contains symlink components");
  const result = runBenchmark();
  const bytes = Buffer.from(JSON.stringify(result, null, 2) + "\n");
  const fd = fs.openSync(target, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  return { status: "BENCHMARK_CAPTURED", benchmarkName: result.benchmarkName, iterations: result.iterations, sha256: crypto.createHash("sha256").update(bytes).digest("hex") };
}

function main(argv = process.argv) {
  if (argv.length !== 4 || argv[2] !== "--out") {
    process.stderr.write("Usage: node quality-gain/benchmark.js --out <new-file>\n");
    return 64;
  }
  try {
    process.stdout.write(JSON.stringify(write(argv[3]), null, 2) + "\n");
    return 0;
  } catch (error) {
    process.stderr.write("X18_BENCHMARK_ERROR: " + error.message + "\n");
    return 64;
  }
}
if (require.main === module) process.exitCode = main();
module.exports = { RUNS, WARMUP, buildWorkload, getCommit, runBenchmark, write, main };
