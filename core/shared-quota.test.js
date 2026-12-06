"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createSharedQuotaStore, createSharedRateLimiter } = require("./shared-quota");

function temporaryDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "samurai-shared-quota-"));
}

function callLimiter(limiter, req = {}) {
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  let next = false;
  return Promise.resolve(limiter({ requestId: "quota-test", ...req }, res, () => { next = true; }))
    .then(() => ({ res, next }));
}

test("shared quota is atomic across independent Node processes", async () => {
  const directory = temporaryDirectory();
  const filePath = path.join(directory, "quota.json");
  const modulePath = path.join(__dirname, "shared-quota.js");
  try {
    const script = `const {createSharedQuotaStore}=require(process.argv[1]);(async()=>{const s=createSharedQuotaStore({filePath:process.argv[2],lockTimeoutMs:10000});const r=await s.consume({key:"tenant-a",windowMs:60000,max:5});process.stdout.write(JSON.stringify(r));})().catch(e=>{process.stderr.write(e.code||e.message);process.exit(2);});`;
    const children = Array.from({ length: 12 }, () => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["-e", script, modulePath, filePath], { stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", chunk => { stdout += chunk; });
      child.stderr.on("data", chunk => { stderr += chunk; });
      child.once("error", reject);
      child.once("close", code => code === 0 ? resolve(JSON.parse(stdout)) : reject(new Error(stderr || "child failed")));
    }));
    const results = await Promise.all(children);
    assert.equal(results.filter(result => result.allowed).length, 5);
    assert.equal(results.filter(result => !result.allowed).length, 7);
    assert.equal(results.reduce((sum, result) => sum + result.count, 0), 78);
    if (process.platform !== "win32") assert.equal(fs.statSync(filePath).mode & 0o077, 0);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("different quota windows are retained independently", async () => {
  const directory = temporaryDirectory();
  try {
    let now = 100000;
    const store = createSharedQuotaStore({ filePath: path.join(directory, "quota.json"), clock: () => now });
    await store.consume({ key: "long", windowMs: 60000, max: 1 });
    await store.consume({ key: "short", windowMs: 1000, max: 1 });
    now += 2000;
    const long = await store.consume({ key: "long", windowMs: 60000, max: 1 });
    const short = await store.consume({ key: "short", windowMs: 1000, max: 1 });
    assert.equal(long.allowed, false);
    assert.equal(short.allowed, true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("corrupt shared quota state fails closed and is not overwritten", async () => {
  const directory = temporaryDirectory();
  const filePath = path.join(directory, "quota.json");
  try {
    fs.writeFileSync(filePath, "{broken", { mode: 0o600 });
    const store = createSharedQuotaStore({ filePath });
    await assert.rejects(store.consume({ key: "tenant-a", windowMs: 60000, max: 2 }), error => error.code === "QUOTA_STATE_INVALID");
    assert.equal(fs.readFileSync(filePath, "utf8"), "{broken");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("malformed bucket records fail closed instead of resetting tenant counters", async () => {
  const directory = temporaryDirectory();
  const filePath = path.join(directory, "quota.json");
  try {
    fs.writeFileSync(filePath, JSON.stringify({ version: 1, buckets: {
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": { startedAt: 1, count: -4, windowMs: 60000 }
    } }), { mode: 0o600 });
    const original = fs.readFileSync(filePath, "utf8");
    const store = createSharedQuotaStore({ filePath });
    await assert.rejects(store.consume({ key: "tenant-a", windowMs: 60000, max: 2 }), error => error.code === "QUOTA_STATE_INVALID");
    assert.equal(fs.readFileSync(filePath, "utf8"), original);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("busy shared quota lock fails closed within configured bound", async () => {
  const directory = temporaryDirectory();
  const filePath = path.join(directory, "quota.json");
  try {
    fs.writeFileSync(filePath + ".lock", JSON.stringify({ version: 1, pid: 999999, hostname: "unknown", token: "held" }), { mode: 0o600 });
    const store = createSharedQuotaStore({ filePath, lockTimeoutMs: 100 });
    await assert.rejects(store.consume({ key: "tenant-a", windowMs: 60000, max: 2 }), error => error.code === "QUOTA_LOCK_BUSY");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("shared rate middleware returns 429 and fails closed with 503 on storage errors", async () => {
  const directory = temporaryDirectory();
  try {
    const store = createSharedQuotaStore({ filePath: path.join(directory, "quota.json") });
    const limiter = createSharedRateLimiter({ store, windowMs: 60000, max: 1, keyGenerator: req => req.auth.tenantId });
    const first = await callLimiter(limiter, { auth: { tenantId: "tenant-a" } });
    const blocked = await callLimiter(limiter, { auth: { tenantId: "tenant-a" } });
    assert.equal(first.next, true);
    assert.equal(blocked.res.statusCode, 429);
    assert.equal(blocked.res.body.error.code, "RATE_LIMITED");
    const broken = createSharedRateLimiter({
      store: { consume: async () => { throw Object.assign(new Error("private detail"), { code: "QUOTA_STATE_INVALID" }); } },
      windowMs: 60000, max: 1
    });
    const unavailable = await callLimiter(broken);
    assert.equal(unavailable.res.statusCode, 503);
    assert.equal(unavailable.res.body.error.message.includes("private detail"), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
