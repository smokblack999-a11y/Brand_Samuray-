"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createGithubReliabilityWorker, normalizeInterval } = require("./github-reliability-worker");

function fakeScheduler() {
  const scheduled = [];
  const cancelled = [];
  return {
    scheduled,
    cancelled,
    setIntervalFn(fn, ms) {
      const handle = { fn, ms, unrefCalled: false, unref() { this.unrefCalled = true; } };
      scheduled.push(handle);
      return handle;
    },
    clearIntervalFn(handle) { cancelled.push(handle); }
  };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test("poll interval is bounded and defaults safely", () => {
  assert.equal(normalizeInterval(undefined), 300000);
  assert.equal(normalizeInterval("bad"), 300000);
  assert.equal(normalizeInterval(1000), 30000);
  assert.equal(normalizeInterval(9000000), 3600000);
  assert.equal(normalizeInterval(45000), 45000);
});

test("starts with an immediate check, schedules one timer, and stops cleanly", async () => {
  const scheduler = fakeScheduler();
  let checks = 0;
  const worker = createGithubReliabilityWorker({
    monitor: { async check() { checks += 1; return { status: "operational" }; } },
    store: { record() { return { recorded: false, duplicate: false }; } },
    intervalMs: 45000,
    setIntervalFn: scheduler.setIntervalFn,
    clearIntervalFn: scheduler.clearIntervalFn
  });
  assert.equal(worker.start(), true);
  assert.equal(worker.start(), false);
  assert.equal(scheduler.scheduled.length, 1);
  assert.equal(scheduler.scheduled[0].ms, 45000);
  assert.equal(scheduler.scheduled[0].unrefCalled, true);
  await flush();
  assert.equal(checks, 1);
  assert.deepEqual(worker.getState(), { running: true, inFlight: false, intervalMs: 45000 });
  assert.equal(worker.stop(), true);
  assert.equal(worker.stop(), false);
  assert.deepEqual(scheduler.cancelled, [scheduler.scheduled[0]]);
  assert.equal(worker.getState().running, false);
});

test("overlapping timer ticks are skipped while a provider check is in flight", async () => {
  const scheduler = fakeScheduler();
  let resolveCheck;
  let checks = 0;
  const worker = createGithubReliabilityWorker({
    monitor: { check() { checks += 1; return new Promise(resolve => { resolveCheck = resolve; }); } },
    store: { record() { return { recorded: true }; } },
    setIntervalFn: scheduler.setIntervalFn,
    clearIntervalFn: scheduler.clearIntervalFn
  });
  worker.start();
  await Promise.resolve();
  const skipped = await scheduler.scheduled[0].fn();
  assert.equal(skipped, undefined);
  assert.equal(checks, 1);
  resolveCheck({ status: "degraded" });
  await flush();
  assert.equal(worker.getState().inFlight, false);
  worker.stop();
});

test("stopAndWait drains the in-flight check and prevents queued ticks", async () => {
  const scheduler = fakeScheduler();
  let resolveCheck;
  let checks = 0;
  const worker = createGithubReliabilityWorker({
    monitor: { check() { checks += 1; return new Promise(resolve => { resolveCheck = resolve; }); } },
    store: { record() { return { recorded: true }; } },
    setIntervalFn: scheduler.setIntervalFn,
    clearIntervalFn: scheduler.clearIntervalFn
  });
  worker.start();
  await Promise.resolve();
  let drained = false;
  const stopping = worker.stopAndWait().then(() => { drained = true; });
  await Promise.resolve();
  assert.equal(drained, false);
  assert.equal(worker.getState().running, false);
  assert.equal(worker.getState().inFlight, true);
  resolveCheck({ status: "operational" });
  await stopping;
  assert.equal(drained, true);
  assert.equal(worker.getState().inFlight, false);
  await scheduler.scheduled[0].fn();
  assert.equal(checks, 1);
});

test("provider errors are reported without stopping future polling", async () => {
  const scheduler = fakeScheduler();
  const failures = [];
  let checks = 0;
  const worker = createGithubReliabilityWorker({
    monitor: { async check() {
      checks += 1;
      if (checks === 1) {
        const error = new Error("private upstream detail");
        error.code = "UPSTREAM_TIMEOUT";
        throw error;
      }
      return { status: "operational" };
    } },
    store: { record() { return { recorded: false, duplicate: false }; } },
    onError: failure => failures.push(failure),
    setIntervalFn: scheduler.setIntervalFn,
    clearIntervalFn: scheduler.clearIntervalFn
  });
  worker.start();
  await flush();
  assert.deepEqual(failures, [{ ok: false, code: "UPSTREAM_TIMEOUT" }]);
  scheduler.scheduled[0].fn();
  await flush();
  assert.equal(checks, 2);
  assert.equal(worker.getState().running, true);
  worker.stop();
});

test("journal write errors are reported and later polls continue", async () => {
  const scheduler = fakeScheduler();
  const failures = [];
  let writes = 0;
  const worker = createGithubReliabilityWorker({
    monitor: { async check() { return { status: "degraded" }; } },
    store: { record() {
      writes += 1;
      if (writes === 1) {
        const error = new Error("journal path must not be exposed");
        error.code = "GITHUB_RELIABILITY_STORE_CAPACITY_REACHED";
        throw error;
      }
      return { recorded: true };
    } },
    onError: failure => failures.push(failure),
    setIntervalFn: scheduler.setIntervalFn,
    clearIntervalFn: scheduler.clearIntervalFn
  });
  worker.start();
  await flush();
  assert.deepEqual(failures, [{ ok: false, code: "GITHUB_RELIABILITY_STORE_CAPACITY_REACHED" }]);
  scheduler.scheduled[0].fn();
  await flush();
  assert.equal(writes, 2);
  assert.equal(worker.getState().running, true);
  worker.stop();
});

test("stopped worker does not run a queued timer callback", async () => {
  const scheduler = fakeScheduler();
  let checks = 0;
  const worker = createGithubReliabilityWorker({
    monitor: { async check() { checks += 1; return { status: "operational" }; } },
    store: { record() { return {}; } },
    setIntervalFn: scheduler.setIntervalFn,
    clearIntervalFn: scheduler.clearIntervalFn
  });
  worker.start();
  await flush();
  worker.stop();
  await scheduler.scheduled[0].fn();
  assert.equal(checks, 1);
});
