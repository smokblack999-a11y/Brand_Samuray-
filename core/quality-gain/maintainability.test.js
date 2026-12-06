"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const M = require("./maintainability");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "x18-maintainability-"));
  const source = path.join(root, "source");
  fs.mkdirSync(source, { mode: 0o700 });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, source };
}

test("maintainability analyzer scans deterministic JS inventory and counts diagnostics", t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.source, "a.js"), [
    "// TODO: remove this after migration",
    "const value = 1;",
    "const note = \"" + "x".repeat(181) + "\";"
  ].join("\n"));
  fs.writeFileSync(path.join(f.source, "b.mjs"), Array(802).fill("export const item = 1;").join("\n"));
  fs.mkdirSync(path.join(f.source, "node_modules"));
  fs.writeFileSync(path.join(f.source, "node_modules", "ignored.js"), "// FIXME: ignored\n");

  const first = M.analyze({
    root: f.source,
    commitSha: "a".repeat(40),
    sourceRef: "static-analysis://github.com/example/repo/commit/" + "a".repeat(40),
    capturedAt: "2026-12-07T00:00:00.000Z"
  });
  const second = M.analyze({
    root: f.source,
    commitSha: "a".repeat(40),
    sourceRef: "static-analysis://github.com/example/repo/commit/" + "a".repeat(40),
    capturedAt: "2026-12-07T00:00:00.000Z"
  });

  assert.equal(first.filesScanned, 2);
  assert.equal(first.diagnostics, 3);
  assert.deepEqual(first.ruleCounts, {
    deferredWorkMarkers: 1,
    overlongLines: 1,
    oversizedFiles: 1
  });
  assert.deepEqual(first, second);
});

test("analyzer requires commit-pinned evidence and a source file", t => {
  const f = fixture(t);
  assert.throws(() => M.analyze({ root: f.source, commitSha: "bad", sourceRef: "static-analysis://run/1" }),
    error => error.code === "X18_MAINTAINABILITY_COMMIT_INVALID");
  assert.throws(() => M.analyze({
    root: f.source, commitSha: "a".repeat(40), sourceRef: "static-analysis://run/1"
  }), error => error.code === "X18_MAINTAINABILITY_EMPTY");
});

test("report writer emits adapter-compatible JSON and refuses overwrite", t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.source, "index.js"), "module.exports = 1;\n");
  const output = path.join(f.root, "maintainability.json");
  const options = {
    root: f.source, output, commitSha: "b".repeat(40),
    sourceRef: "static-analysis://github.com/example/repo/commit/" + "b".repeat(40),
    capturedAt: "2026-12-07T00:00:00.000Z"
  };
  const result = M.writeReport(options);
  const report = JSON.parse(fs.readFileSync(output, "utf8"));
  assert.equal(result.status, "MAINTAINABILITY_EVIDENCE_CREATED");
  assert.deepEqual(Object.keys(report).sort(), [
    "capturedAt", "commitSha", "diagnostics", "filesScanned", "schemaVersion", "sourceRef", "tool"
  ].sort());
  assert.equal(report.filesScanned, 1);
  assert.equal(report.diagnostics, 0);
  assert.throws(() => M.writeReport(options), error => error.code === "EEXIST");
});

test("scanner skips symlinks instead of following them", t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.root, "outside.js"), "// TODO: outside\n");
  try {
    fs.symlinkSync(path.join(f.root, "outside.js"), path.join(f.source, "linked.js"));
  } catch (error) {
    if (["EPERM", "ENOTSUP"].includes(error.code)) return t.skip("symlinks unavailable");
    throw error;
  }
  fs.writeFileSync(path.join(f.source, "inside.js"), "module.exports = true;\n");
  const files = M.listSourceFiles(f.source);
  assert.deepEqual(files, [path.join(f.source, "inside.js")]);
});
