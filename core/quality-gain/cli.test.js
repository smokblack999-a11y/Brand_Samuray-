"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { DIMENSIONS } = require("./engine");
const CLI = path.join(__dirname, "cli.js");

function fixture(uplift = 0.2) {
  const evidenceFiles = {};
  const metrics = DIMENSIONS.map(dimension => {
    const id = dimension + ".sample";
    const bytes = Buffer.from("SAMURAI X18 measured evidence: " + dimension);
    const filename = id + ".txt";
    evidenceFiles[id] = filename;
    return {
      id, dimension, baseline: 100,
      candidate: dimension === "performance" ? 100 * (1-uplift) : 100 * (1+uplift),
      direction: dimension === "performance" ? "lower" : "higher",
      weight: 1, unit: "score", sampleCount: 50,
      evidenceRef: "ci://quality/" + dimension,
      evidenceHash: crypto.createHash("sha256").update(bytes).digest("hex"),
      observedAt: "2026-12-06T10:00:00.000Z",
      bytes
    };
  });
  return { metrics, evidenceFiles };
}
function run(t, data, options = {}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-x18-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for (const m of data.metrics) {
    if (m.id === options.skipEvidenceId) continue;
    const name = data.evidenceFiles[m.id];
    if (typeof name === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name)) {
      fs.writeFileSync(path.join(dir,name),m.bytes,{mode:0o600});
    }
  }
  const report={metrics:data.metrics.map(({bytes,...m})=>m),evidenceFiles:data.evidenceFiles};
  const file=path.join(dir,"report.json");
  fs.writeFileSync(file,JSON.stringify(report),{mode:0o600});
  return spawnSync(process.execPath,[CLI,file],{encoding:"utf8"});
}
test("CLI verifies all evidence digests before ACCEPT",t=>{
 const r=run(t,fixture()); assert.equal(r.status,0); const report=JSON.parse(r.stdout); assert.equal(report.decision,"ACCEPT"); assert.equal(report.evidence.localArtifactVerification,"VERIFIED"); assert.equal(report.evidence.verifiedArtifactCount,7);
});
test("CLI returns HOLD and REJECT for below-target and regression",t=>{
 const hold=run(t,fixture(.1)); assert.equal(hold.status,2);
 const bad=fixture(); bad.metrics[0].candidate=90; const reject=run(t,bad); assert.equal(reject.status,3);
});
test("CLI rejects digest mismatch, absent artifact and path traversal",t=>{
 const mismatch=fixture(); mismatch.metrics[0].bytes=Buffer.from("tampered");
 const a=run(t,mismatch); assert.equal(a.status,64); assert.match(a.stderr,/QUALITY_EVIDENCE_DIGEST_MISMATCH/);
 const absent=fixture(); absent.evidenceFiles[absent.metrics[0].id]="missing.txt";
 const b=run(t,absent,{skipEvidenceId:absent.metrics[0].id}); assert.equal(b.status,64); assert.match(b.stderr,/QUALITY_EVIDENCE_READ_FAILED/);
 const traversal=fixture(); traversal.evidenceFiles[traversal.metrics[0].id]="../outside";
 const c=run(t,traversal); assert.equal(c.status,64); assert.match(c.stderr,/QUALITY_EVIDENCE_FILENAME_UNSAFE/);
});
test("CLI rejects symlink evidence and symlink report",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-x18-symlink-"));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const data=fixture(), target=path.join(dir,"target.txt");
 fs.writeFileSync(target,data.metrics[0].bytes);
 try { fs.symlinkSync(target,path.join(dir,data.evidenceFiles[data.metrics[0].id])); }
 catch(e){ if(e.code==="EPERM"||e.code==="ENOTSUP") return t.skip("Symlinks unavailable"); throw e; }
 for(const m of data.metrics.slice(1)) fs.writeFileSync(path.join(dir,data.evidenceFiles[m.id]),m.bytes);
 const report={metrics:data.metrics.map(({bytes,...m})=>m),evidenceFiles:data.evidenceFiles};
 const actual=path.join(dir,"actual.json"), link=path.join(dir,"link.json");
 fs.writeFileSync(actual,JSON.stringify(report)); fs.symlinkSync(actual,link);
 const evidence=spawnSync(process.execPath,[CLI,actual],{encoding:"utf8"});
 assert.equal(evidence.status,64); assert.match(evidence.stderr,/QUALITY_EVIDENCE_FILE_UNSAFE/);
 const reportLink=spawnSync(process.execPath,[CLI,link],{encoding:"utf8"});
 assert.equal(reportLink.status,64); assert.match(reportLink.stderr,/QUALITY_REPORT_FILE_UNSAFE/);
});
test("CLI rejects malformed JSON and incomplete evidence mapping",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-x18-invalid-"));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,"report.json"); fs.writeFileSync(file,"{bad");
 const malformed=spawnSync(process.execPath,[CLI,file],{encoding:"utf8"});
 assert.equal(malformed.status,64); assert.match(malformed.stderr,/QUALITY_REPORT_READ_FAILED/);
 const data=fixture(); delete data.evidenceFiles[data.metrics[0].id];
 for(const m of data.metrics) fs.writeFileSync(path.join(dir,data.evidenceFiles[m.id]||"unused-"+m.id),m.bytes);
 const report={metrics:data.metrics.map(({bytes,...m})=>m),evidenceFiles:data.evidenceFiles};
 fs.writeFileSync(file,JSON.stringify(report));
 const invalid=spawnSync(process.execPath,[CLI,file],{encoding:"utf8"});
 assert.equal(invalid.status,64); assert.match(invalid.stderr,/QUALITY_EVIDENCE_FILES_INCOMPLETE/);
});
