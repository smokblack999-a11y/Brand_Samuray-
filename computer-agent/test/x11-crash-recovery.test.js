"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createJobStore } = require("../src/job-store");
const { createExecutionJournal } = require("../src/execution-journal");

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x11-crash-"));
  return {
    dir,
    jobs: path.join(dir, "jobs.json"),
    journal: path.join(dir, "events.jsonl"),
    effects: path.join(dir, "external-effects.log"),
    close() { fs.rmSync(dir, { recursive: true, force: true }); }
  };
}

const crashScript = String.raw`
  const fs = require("node:fs");
  const { createJobStore } = require(process.argv[1]);
  const { createExecutionJournal } = require(process.argv[2]);
  const jobs = createJobStore(process.argv[3]);
  const journal = createExecutionJournal(process.argv[4]);
  const effects = process.argv[5];
  const stage = process.argv[6];

  let job = jobs.create({ id: "crash-job", status: "queued", result: null });
  if (stage === "queued") process.exit(86);

  job = jobs.update({ ...job, status: "running" });
  journal.append({ jobId: job.id, type: "ATTEMPT_STARTED" });
  if (stage === "attempt") process.exit(86);

  journal.append({
    jobId: job.id,
    type: "DISPATCH_INTENT_RECORDED",
    details: { operationId: "operation-1", action: "simulated_external_write" }
  });
  if (stage === "intent") process.exit(86);

  // Deterministic stand-in for the external side effect. This is not a browser test.
  const fd = fs.openSync(effects, "a", 0o600);
  try { fs.writeSync(fd, "effect-applied\\n"); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  if (stage === "effect") process.exit(86);

  journal.append({
    jobId: job.id,
    type: "ACTION_RESULT_RECORDED",
    details: { operationId: "operation-1", action: "simulated_external_write", outcome: "returned" }
  });
  if (stage === "result") process.exit(86);
  process.exit(0);
`;

const scenarios = [
  ["queued", "interrupted_before_attempt", 0],
  ["attempt", "interrupted_before_dispatch", 0],
  ["intent", "outcome_unknown", 0],
  ["effect", "outcome_unknown", 1],
  ["result", "outcome_unknown", 1]
];

for (const [stage, expectedStatus, expectedEffects] of scenarios) {
  test("process crash at " + stage + " boundary recovers as " + expectedStatus, (t) => {
    const f = fixture(); t.after(() => f.close());
    const child = spawnSync(process.execPath, [
      "-e",
      crashScript,
      path.resolve(__dirname, "../src/job-store.js"),
      path.resolve(__dirname, "../src/execution-journal.js"),
      f.jobs,
      f.journal,
      f.effects,
      stage
    ], { encoding: "utf8" });

    assert.equal(child.status, stage === "queued" || stage === "attempt" ||
      stage === "intent" || stage === "effect" || stage === "result" ? 86 : 0,
    "child exit status; stderr: " + child.stderr);

    const journal = createExecutionJournal(f.journal).recoverySnapshot();
    assert.equal(journal.ok, true);
    const store = createJobStore(f.jobs);
    assert.deepEqual(store.recoverInterrupted(journal), ["crash-job"]);

    const recovered = store.get("crash-job");
    assert.equal(recovered.status, expectedStatus);
    assert.equal(recovered.result.automaticRetry, false);
    assert.equal((fs.existsSync(f.effects) ? fs.readFileSync(f.effects, "utf8").split(/\\r?\\n/).filter(Boolean).length : 0), expectedEffects);

    // A second startup is idempotent: terminal recovery classification is not replayed.
    assert.deepEqual(createJobStore(f.jobs).recoverInterrupted(journal), []);
    assert.equal(createJobStore(f.jobs).get("crash-job").status, expectedStatus);
    assert.equal((fs.existsSync(f.effects) ? fs.readFileSync(f.effects, "utf8").split(/\\r?\\n/).filter(Boolean).length : 0), expectedEffects);
  });
}
