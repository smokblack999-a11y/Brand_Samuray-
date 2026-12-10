"use strict";

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;
const MIN_INTERVAL_MS = 30 * 1000;
const MAX_INTERVAL_MS = 60 * 60 * 1000;

function normalizeInterval(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_INTERVAL_MS;
  return Math.max(MIN_INTERVAL_MS, Math.min(Math.floor(parsed), MAX_INTERVAL_MS));
}

function createGithubReliabilityWorker(options = {}) {
  const monitor = options.monitor;
  const store = options.store;
  if (!monitor || typeof monitor.check !== "function") {
    throw new TypeError("monitor.check is required");
  }
  if (!store || typeof store.record !== "function") {
    throw new TypeError("store.record is required");
  }

  const intervalMs = normalizeInterval(options.intervalMs);
  const schedule = options.setIntervalFn || setInterval;
  const cancel = options.clearIntervalFn || clearInterval;
  const onError = typeof options.onError === "function" ? options.onError : () => {};
  const onResult = typeof options.onResult === "function" ? options.onResult : () => {};
  let timer = null;
  let inFlight = false;
  let activeRun = null;
  let stopped = true;

  function tick() {
    if (stopped || inFlight) return Promise.resolve({ skipped: true });
    inFlight = true;
    const run = (async () => {
      try {
        const snapshot = await monitor.check();
        const journal = store.record(snapshot);
        const result = {
          ok: true,
          status: snapshot && snapshot.status || "unknown",
          recorded: Boolean(journal && journal.recorded),
          duplicate: Boolean(journal && journal.duplicate)
        };
        try { onResult(result); } catch { /* observers must not break polling */ }
        return result;
      } catch (error) {
        const failure = {
          ok: false,
          code: String(error && error.code || "GITHUB_RELIABILITY_POLL_FAILED")
        };
        try { onError(failure); } catch { /* observers must not break polling */ }
        return failure;
      } finally {
        inFlight = false;
      }
    })();
    activeRun = run;
    void run.then(() => {
      if (activeRun === run) activeRun = null;
    });
    return run;
  }

  function start() {
    if (!stopped) return false;
    stopped = false;
    timer = schedule(() => { void tick(); }, intervalMs);
    if (timer && typeof timer.unref === "function") timer.unref();
    void tick();
    return true;
  }

  function stop() {
    if (stopped) return false;
    stopped = true;
    if (timer !== null) cancel(timer);
    timer = null;
    return true;
  }

  function stopAndWait() {
    stop();
    return activeRun || Promise.resolve();
  }

  return {
    start,
    stop,
    stopAndWait,
    tick,
    getState() {
      return { running: !stopped, inFlight, intervalMs };
    }
  };
}

module.exports = { createGithubReliabilityWorker, normalizeInterval };
