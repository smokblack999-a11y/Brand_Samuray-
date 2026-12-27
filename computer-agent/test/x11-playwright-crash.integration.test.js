"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const https = require("node:https");
const { spawn, spawnSync } = require("node:child_process");
const { createJobStore } = require("../src/job-store");
const { createExecutionJournal } = require("../src/execution-journal");

const childScript = String.raw\`
  const targetUrl = process.argv[1];
  const crashAt = process.argv[2];
  const { validateTask } = require("./src/policy");
  const { jobStore, createAdmissionContext, runJob } = require("./src/server");

  const task = validateTask({
    url: targetUrl,
    steps: [{ action: "read", target: "h1" }]
  });
  const job = jobStore.create({
    id: "playwright-crash-" + crashAt,
    status: "queued",
    admissionContext: createAdmissionContext(task),
    result: null
  });

  const parsed = new URL(targetUrl);
  runJob(job, task, null, {
    launchOptions: { args: ["--no-sandbox", "--ignore-certificate-errors"] },
    contextOptions: { ignoreHTTPSErrors: true },
    isAllowedHost: async (url, allowedHosts) => {
      const candidate = new URL(url);
      return candidate.protocol === "https:" &&
        candidate.hostname === "127.0.0.1" &&
        candidate.port === parsed.port &&
        allowedHosts.includes("127.0.0.1");
    },
    onBoundary: async boundary => {
      if (boundary === crashAt) process.exit(86);
    }
  }).then(() => process.exit(0)).catch(error => {
    process.stderr.write(String(error.stack || error));
    process.exit(1);
  });
\`;

const scenarios = [
  ["attempt_started", "interrupted_before_dispatch", 0],
  ["dispatch_intent_persisted", "outcome_unknown", 0],
  ["browser_action_returned", "outcome_unknown", 1],
  ["action_result_persisted", "outcome_unknown", 1]
];

for (const [boundary, expectedStatus, expectedRequests] of scenarios) {
  test("real Chromium crash at " + boundary + " recovers as " + expectedStatus, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x11-playwright-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    const keyPath = path.join(dir, "key.pem");
    const certPath = path.join(dir, "cert.pem");
    const cert = spawnSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes",
      "-keyout", keyPath, "-out", certPath,
      "-subj", "/CN=127.0.0.1",
      "-addext", "subjectAltName=IP:127.0.0.1",
      "-days", "1"
    ], { encoding: "utf8" });
    assert.equal(cert.status, 0, "openssl certificate generation failed: " + cert.stderr);

    let sideEffectCount = 0;
    const fixtureServer = https.createServer({
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath)
    }, (req, res) => {
      if (req.url === "/trigger") sideEffectCount += 1;
      res.writeHead(req.url === "/trigger" ? 200 : 404, { "content-type": "text/html" });
      res.end("<!doctype html><html><body><h1>isolated fixture</h1></body></html>");
    });
    await new Promise((resolve, reject) => {
      fixtureServer.once("error", reject);
      fixtureServer.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise(resolve => fixtureServer.close(() => resolve())));

    const port = fixtureServer.address().port;
    const targetUrl = "https://127.0.0.1:" + port + "/trigger";
    const jobsPath = path.join(dir, "jobs.json");
    const journalPath = path.join(dir, "execution.jsonl");

    const child = spawn(process.execPath, ["-e", childScript, targetUrl, boundary], {
      cwd: path.resolve(__dirname, ".."),
      env: {
        ...process.env,
        NODE_ENV: "test",
        COMPUTER_AGENT_ALLOWED_HOSTS: "127.0.0.1",
        COMPUTER_AGENT_JOB_STORE: jobsPath,
        COMPUTER_AGENT_EXECUTION_JOURNAL: journalPath
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", chunk => { stderr += chunk; });
    const exit = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error("Chromium crash test timed out; stderr: " + stderr));
      }, 90000);
      child.once("error", error => { clearTimeout(timer); reject(error); });
      child.once("close", (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal });
      });
    });

    assert.equal(exit.code, 86, "child did not stop at requested crash boundary; stderr: " + stderr);
    assert.equal(sideEffectCount, expectedRequests, "unexpected number of local HTTP side effects");

    const journal = createExecutionJournal(journalPath).recoverySnapshot();
    assert.equal(journal.ok, true);
    const store = createJobStore(jobsPath);
    assert.deepEqual(store.recoverInterrupted(journal), ["playwright-crash-" + boundary]);

    const recovered = store.get("playwright-crash-" + boundary);
    assert.equal(recovered.status, expectedStatus);
    assert.equal(recovered.result.automaticRetry, false);
    assert.deepEqual(store.recoverInterrupted(journal), []);
    assert.equal(sideEffectCount, expectedRequests, "recovery must not replay the browser action");
  }, { timeout: 100000 });
}
