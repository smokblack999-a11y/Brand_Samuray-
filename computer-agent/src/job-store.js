"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");

const SCHEMA_V1 = "samurai-computer-agent-jobs/v1";
const SCHEMA_V2 = "samurai-computer-agent-jobs/v2";
const LOCK_WAIT_MS = 5000;
const LOCK_POLL_MS = 20;

function codedError(code) {
  return Object.assign(new Error(code), { code });
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function wait(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function canonicalTime(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) &&
    new Date(Date.parse(value)).toISOString() === value;
}

function validateContextTransition(current, next) {
  if (current.admissionContext !== undefined &&
      !isDeepStrictEqual(current.admissionContext, next.admissionContext)) {
    throw codedError("JOB_ADMISSION_CONTEXT_IMMUTABLE");
  }
  if (current.admissionContext === undefined && next.admissionContext !== undefined) {
    throw codedError("JOB_ADMISSION_CONTEXT_CANNOT_BE_ADDED_AFTER_ADMISSION");
  }

  if (current.recoveryContext !== undefined) {
    if (!isDeepStrictEqual(current.recoveryContext, next.recoveryContext)) {
      throw codedError("JOB_RECOVERY_CONTEXT_IMMUTABLE");
    }
    return;
  }
  if (next.recoveryContext === undefined) return;

  const admission = current.admissionContext;
  const attempt = next.recoveryContext;
  if (current.status !== "queued" || next.status !== "running" ||
      !admission || admission.schema !== "samurai-x10-recovery-admission/v1" ||
      !canonicalTime(admission.admittedAt) ||
      !/^sha256:[a-f0-9]{64}$/.test(admission.operationFingerprint || "") ||
      !/^sha256:[a-f0-9]{64}$/.test(admission.targetFingerprint || "") ||
      !attempt || attempt.schema !== "samurai-x10-recovery-attempt/v1" ||
      !canonicalTime(attempt.admittedAt) || !canonicalTime(attempt.attemptedAt) ||
      attempt.admittedAt !== admission.admittedAt ||
      Date.parse(attempt.attemptedAt) < Date.parse(admission.admittedAt) ||
      attempt.operationFingerprint !== admission.operationFingerprint ||
      attempt.targetFingerprint !== admission.targetFingerprint) {
    throw codedError("JOB_RECOVERY_CONTEXT_INVALID");
  }
}

function createJobStore(filePath = process.env.COMPUTER_AGENT_JOB_STORE ||
  path.join(__dirname, "..", "data", "jobs.json"), options = {}) {
  const target = path.resolve(filePath);
  const lockDir = target + ".lock";
  const lockWaitMs = Math.max(100, Math.min(Number(options.lockWaitMs) || LOCK_WAIT_MS, 30000));

  function readSnapshot() {
    if (!fs.existsSync(target)) return { schema: SCHEMA_V2, revision: 0, jobs: [] };
    let parsed;
    try { parsed = JSON.parse(fs.readFileSync(target, "utf8")); }
    catch { throw codedError("JOB_STORE_CORRUPT"); }
    if (!parsed || ![SCHEMA_V1, SCHEMA_V2].includes(parsed.schema) || !Array.isArray(parsed.jobs)) {
      throw codedError("JOB_STORE_SCHEMA_INVALID");
    }
    const seen = new Set();
    const jobs = parsed.jobs.map(job => {
      if (!job || typeof job.id !== "string" || !job.id || seen.has(job.id)) {
        throw codedError("JOB_STORE_RECORD_INVALID");
      }
      seen.add(job.id);
      const version = parsed.schema === SCHEMA_V1 ? 1 : job.version;
      if (!Number.isSafeInteger(version) || version < 1) throw codedError("JOB_STORE_RECORD_INVALID");
      return { ...job, version };
    });
    const revision = parsed.schema === SCHEMA_V1 ? jobs.length : parsed.revision;
    if (!Number.isSafeInteger(revision) || revision < 0) throw codedError("JOB_STORE_REVISION_INVALID");
    return { schema: SCHEMA_V2, revision, jobs };
  }

  function withLock(fn) {
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    const started = Date.now();
    let acquired = false;
    let lockIdentity = null;
    let lockToken = null;

    function releaseOwnedLock() {
      if (!lockIdentity || !lockToken) return;
      try {
        const current = fs.statSync(lockDir);
        const owner = JSON.parse(fs.readFileSync(path.join(lockDir, "owner.json"), "utf8"));
        if (current.dev === lockIdentity.dev && current.ino === lockIdentity.ino && owner.token === lockToken) {
          fs.rmSync(lockDir, { recursive: true, force: true });
        }
      } catch {}
    }

    while (!acquired) {
      let createdDirectory = false;
      try {
        fs.mkdirSync(lockDir, { mode: 0o700 });
        createdDirectory = true;
        lockIdentity = fs.statSync(lockDir);
        lockToken = crypto.randomUUID();
        const ownerPath = path.join(lockDir, "owner.json");
        fs.writeFileSync(ownerPath, JSON.stringify({
          pid: process.pid, token: lockToken, acquiredAt: new Date().toISOString()
        }), { flag: "wx", mode: 0o600 });
        const fd = fs.openSync(ownerPath, "r");
        try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        acquired = true;
      } catch (error) {
        if (createdDirectory) releaseOwnedLock();
        lockIdentity = null;
        lockToken = null;
        if (error.code !== "EEXIST" && error.code !== "ENOTEMPTY") throw error;
        if (Date.now() - started >= lockWaitMs) throw codedError("JOB_STORE_LOCK_TIMEOUT");
        wait(LOCK_POLL_MS);
      }
    }

    try { return fn(); }
    finally { releaseOwnedLock(); }
  }

  function persist(snapshot) {
    const data = JSON.stringify(snapshot) + "\n";
    const temp = target + "." + process.pid + "." + crypto.randomUUID() + ".tmp";
    let fd;
    try {
      fd = fs.openSync(temp, "wx", 0o600);
      fs.writeFileSync(fd, data, "utf8");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(temp, target);
      const dirFd = fs.openSync(path.dirname(target), "r");
      try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
    } catch (error) {
      if (fd !== undefined) try { fs.closeSync(fd); } catch {}
      try { fs.unlinkSync(temp); } catch {}
      throw error;
    }
  }

  function create(job) {
    if (!job || typeof job.id !== "string" || !job.id) throw codedError("JOB_ID_INVALID");
    if (job.recoveryContext !== undefined) {
      throw codedError("JOB_RECOVERY_CONTEXT_MUST_BE_CREATED_AT_START");
    }
    if (job.admissionContext !== undefined) {
      const admission = job.admissionContext;
      if (!admission || admission.schema !== "samurai-x10-recovery-admission/v1" ||
          !canonicalTime(admission.admittedAt) ||
          !/^sha256:[a-f0-9]{64}$/.test(admission.operationFingerprint || "") ||
          !/^sha256:[a-f0-9]{64}$/.test(admission.targetFingerprint || "")) {
        throw codedError("JOB_ADMISSION_CONTEXT_INVALID");
      }
    }
    return withLock(() => {
      const snapshot = readSnapshot();
      if (snapshot.jobs.some(item => item.id === job.id)) throw codedError("JOB_ID_INVALID_OR_DUPLICATE");
      const stored = { ...clone(job), version: 1 };
      snapshot.jobs.push(stored);
      snapshot.revision += 1;
      persist(snapshot);
      return clone(stored);
    });
  }

  function update(job, options = {}) {
    if (!job || typeof job.id !== "string" || !job.id) throw codedError("JOB_ID_INVALID");
    return withLock(() => {
      const snapshot = readSnapshot();
      const index = snapshot.jobs.findIndex(item => item.id === job.id);
      if (index < 0) throw codedError("JOB_NOT_FOUND");
      const current = snapshot.jobs[index];
      const expectedVersion = options.expectedVersion ?? job.version;
      if (expectedVersion !== undefined && expectedVersion !== current.version) {
        throw codedError("JOB_VERSION_CONFLICT");
      }
      validateContextTransition(current, job);
      const stored = { ...clone(job), version: current.version + 1 };
      snapshot.jobs[index] = stored;
      snapshot.revision += 1;
      persist(snapshot);
      return clone(stored);
    });
  }

  function get(id) {
    const snapshot = readSnapshot();
    const job = snapshot.jobs.find(item => item.id === id);
    return job ? clone(job) : null;
  }

  function list(limit = 200) {
    const snapshot = readSnapshot();
    const bounded = Math.max(1, Math.min(Number(limit) || 200, 1000));
    return snapshot.jobs.slice(-bounded).map(clone);
  }

  function recoverInterrupted(recoverySnapshot = null) {
    if (recoverySnapshot !== null &&
        (!recoverySnapshot || recoverySnapshot.ok !== true ||
         !recoverySnapshot.jobs || typeof recoverySnapshot.jobs !== "object" ||
         Array.isArray(recoverySnapshot.jobs))) {
      throw codedError("JOB_RECOVERY_JOURNAL_INVALID");
    }
    return withLock(() => {
      const snapshot = readSnapshot();
      const changed = [];
      for (const job of snapshot.jobs) {
        if (!["queued", "running", "cancelling"].includes(job.status)) continue;

        const trace = recoverySnapshot && recoverySnapshot.jobs[job.id];
        const dispatchCount = trace && Number.isSafeInteger(trace.dispatchCount) && trace.dispatchCount >= 0
          ? trace.dispatchCount : 0;
        const attemptStarted = Boolean(trace && trace.attemptStarted);

        // A queued job with no dispatch record never entered the browser attempt.
        // A running job is considered pre-dispatch only when the journal proves
        // ATTEMPT_STARTED and proves that no dispatch intent was appended.
        // Missing/legacy trace data is conservative: preserve OUTCOME_UNKNOWN.
        if (job.status === "queued" && dispatchCount === 0) {
          job.status = "interrupted_before_attempt";
          job.result = {
            error: "PROCESS_RESTART_BEFORE_ATTEMPT",
            externalEffect: "not_dispatched",
            automaticRetry: false,
            recovery: "EXPLICIT_RE_ADMISSION_REQUIRED"
          };
        } else if (attemptStarted && dispatchCount === 0) {
          job.status = "interrupted_before_dispatch";
          job.result = {
            error: "PROCESS_RESTART_BEFORE_DISPATCH",
            externalEffect: "not_dispatched",
            automaticRetry: false,
            recovery: "EXPLICIT_RE_ADMISSION_REQUIRED"
          };
        } else {
          job.status = "outcome_unknown";
          job.result = {
            error: "PROCESS_RESTART_OUTCOME_UNKNOWN",
            automaticRetry: false,
            recovery: "RECONCILE_EXTERNAL_STATE_BEFORE_ANY_RETRY"
          };
        }
        job.finishedAt = new Date().toISOString();
        job.version += 1;
        changed.push(job.id);
      }
      if (changed.length) {
        snapshot.revision += 1;
        persist(snapshot);
      }
      return changed;
    });
  }

  function health() {
    let snapshot;
    try { snapshot = readSnapshot(); }
    catch (error) {
      return { ok: false, backend: "atomic-json-file-exclusive-lock", multiProcessSafe: true, error: error.code || "JOB_STORE_UNAVAILABLE" };
    }
    return {
      ok: true,
      backend: "atomic-json-file-exclusive-lock",
      multiProcessSafe: true,
      lockMode: "exclusive-directory-fail-closed",
      staleLockPolicy: "manual-review-no-automatic-reclamation",
      revision: snapshot.revision,
      jobs: snapshot.jobs.length,
      file: target
    };
  }

  return { create, update, get, list, recoverInterrupted, health };
}

module.exports = { createJobStore };
