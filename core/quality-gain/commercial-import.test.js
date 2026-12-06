"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const C = require("./commercial-import");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "x18-commercial-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const input = {
    schemaVersion: 1,
    system: "SAMURAI CRM export",
    currency: "KZT",
    attributionWindowDays: 30,
    asOf: "2026-12-01T00:00:00.000Z",
    records: [
      { leadKey: "a".repeat(64), qualifiedAt: "2026-10-01T00:00:00.000Z", revenueKzt: 12000 },
      { leadKey: "b".repeat(64), qualifiedAt: "2026-10-15T00:00:00.000Z", revenueKzt: 0 },
      { leadKey: "c".repeat(64), qualifiedAt: "2026-10-20T00:00:00.000Z", revenueKzt: 18000 }
    ]
  };
  const inputPath = path.join(root, "export.json");
  fs.writeFileSync(inputPath, JSON.stringify(input), { mode: 0o600 });
  return { root, input, inputPath, bytes: Buffer.from(JSON.stringify(input)) };
}

test("normalizes matured qualified leads to KZT revenue samples without retaining identifiers", t => {
  const f = fixture(t);
  const report = C.normalizeExport(f.input, f.bytes, { capturedAt: "2026-12-07T00:00:00.000Z" });
  assert.equal(report.qualifiedLeadCount, 3);
  assert.deepEqual(report.revenuePerQualifiedLeadSamples, [12000, 0, 18000]);
  assert.equal(report.currency, "KZT");
  assert.match(report.sourceRef, /^crm-export:\/\/samurai-crm-export\/2026-12-01\/[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(report).includes("a".repeat(64)), false);
  assert.equal(JSON.stringify(report).includes("email"), false);
});

test("rejects a future-dated evidence cutoff", t => {
  const f = fixture(t);
  f.input.asOf = "2027-01-01T00:00:00.000Z";
  assert.throws(() => C.normalizeExport(f.input, Buffer.from(JSON.stringify(f.input)), {
    capturedAt: "2026-12-07T00:00:00.000Z"
  }), error => error.code === "X18_COMMERCIAL_AS_OF_FUTURE");
});
test("rejects incomplete attribution windows", t => {
  const f = fixture(t);
  f.input.records[0].qualifiedAt = "2026-11-15T00:00:00.000Z";
  assert.throws(() => C.normalizeExport(f.input, Buffer.from(JSON.stringify(f.input))),
    error => error.code === "X18_COMMERCIAL_WINDOW_INCOMPLETE");
});

test("rejects duplicate and identifying lead keys", t => {
  const f = fixture(t);
  f.input.records[1].leadKey = f.input.records[0].leadKey;
  assert.throws(() => C.normalizeExport(f.input, Buffer.from(JSON.stringify(f.input))),
    error => error.code === "X18_COMMERCIAL_DUPLICATE_LEAD");
  f.input.records[1].leadKey = "person@example.com";
  assert.throws(() => C.normalizeExport(f.input, Buffer.from(JSON.stringify(f.input))),
    error => error.code === "X18_COMMERCIAL_LEAD_KEY_INVALID");
});

test("rejects unsupported currency, negative revenue, unknown fields and malformed dates", t => {
  const f = fixture(t);
  const copy = value => JSON.parse(JSON.stringify(value));
  for (const mutate of [
    value => { value.currency = "USD"; },
    value => { value.records[0].revenueKzt = -1; },
    value => { value.records[0].customerName = "should-not-be-accepted"; },
    value => { value.records[0].qualifiedAt = "not-a-date"; },
    value => { value.records[0].revenueKzt = 1.5; }
  ]) {
    const changed = copy(f.input);
    mutate(changed);
    assert.throws(() => C.normalizeExport(changed, Buffer.from(JSON.stringify(changed))));
  }
});

test("file writer creates owner-only adapter-compatible output and refuses overwrite", t => {
  const f = fixture(t);
  const output = path.join(f.root, "commercial.json");
  const result = C.writeReport({
    input: f.inputPath,
    output
  });
  const report = JSON.parse(fs.readFileSync(output, "utf8"));
  assert.equal(result.status, "COMMERCIAL_EVIDENCE_CREATED");
  assert.equal(report.qualifiedLeadCount, 3);
  assert.equal(report.revenuePerQualifiedLeadSamples.length, 3);
  assert.equal(fs.statSync(output).mode & 0o777, 0o600);
  assert.throws(() => C.writeReport({
    input: f.inputPath,
    output,
    capturedAt: "2026-12-07T00:00:00.000Z"
  }), error => error.code === "EEXIST");
});

test("refuses a symlink input", t => {
  const f = fixture(t);
  const link = path.join(f.root, "linked.json");
  try { fs.symlinkSync(f.inputPath, link); }
  catch (error) {
    if (["EPERM", "ENOTSUP"].includes(error.code)) return t.skip("symlinks unavailable");
    throw error;
  }
  assert.throws(() => C.readInput(link), error => error.code === "ELOOP" || error.code === "X18_COMMERCIAL_INPUT_UNSAFE");
});
