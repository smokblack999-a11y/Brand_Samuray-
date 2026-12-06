"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {ProviderRegistry}=require("./provider-registry");
const {createEvidencePipeline}=require("./evidence-pipeline");
const {normalizeEvidence}=require("./index");
const {createLocalStore}=require("./store");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {spawn}=require("node:child_process");

function candidate(overrides={}) {
 return {
  title:"Supplier offer",
  sourceUrl:"https://supplier.example/item",
  selectedText:"Fasteners price 12.50 USD",
  offer:{supplier:"Example",product:"Fasteners",price:12.5,currency:"USD"},
  ...overrides
 };
}

function storeMock() {
 const records=[];
 return {
  addMany(inputs) {
   const prepared=inputs.map(input=>normalizeEvidence(input));
   const known=new Map(records.map(record=>[record.evidenceHash,record]));
   const results=[];
   for(const record of prepared) {
    const old=known.get(record.evidenceHash);
    if(old) {
     results.push({record:old,duplicate:true});
    } else {
     known.set(record.evidenceHash,record);
     records.push(record);
     results.push({record,duplicate:false});
    }
   }
   return results.map(result=>({...result,count:records.length}));
  },
  count(){return records.length;}
 };
}

test("provider registration is disabled by default and validates contract",async()=>{
 const registry=new ProviderRegistry();
 assert.throws(()=>registry.register({id:"specstream",capabilities:["search"]}),{code:"PROVIDER_METHOD_MISSING"});
 registry.register({id:"specstream",capabilities:["search"],search:async()=>[]});
 await assert.rejects(registry.run("specstream","search","x"),{code:"PROVIDER_DISABLED"});
});

test("registry dispatches enabled providers with AbortSignal",async()=>{
 const registry=new ProviderRegistry();
 let signal;
 registry.register({id:"local_search",capabilities:["search"],search:async(query,context)=>{signal=context.signal;return query;}});
 registry.enable("local_search");
 assert.equal(await registry.run("local_search","search","bearing"),"bearing");
 assert.ok(signal instanceof AbortSignal);
});

test("registry enforces capability and timeout",async()=>{
 const registry=new ProviderRegistry();
 registry.register({id:"slow_provider",capabilities:["search"],search:()=>new Promise(()=>{})});
 registry.enable("slow_provider");
 await assert.rejects(registry.run("slow_provider","search","x",{timeoutMs:5}),{code:"PROVIDER_TIMEOUT"});
 await assert.rejects(registry.run("slow_provider","extract",[]),{code:"CAPABILITY_UNSUPPORTED"});
});

test("pipeline stores provenance and deduplicates",async()=>{
 const registry=new ProviderRegistry();
 registry.register({id:"local_search",capabilities:["search"],search:async()=>[candidate()]});
 registry.enable("local_search");
 const pipeline=createEvidencePipeline({registry,store:storeMock()});
 const first=await pipeline.search("local_search","fasteners");
 const second=await pipeline.search("local_search","fasteners");
 assert.equal(first.stored,1);
 assert.equal(second.duplicates,1);
 assert.equal(first.evidence[0].provider.id,"local_search");
 assert.equal(first.evidence[0].sourceTrust,"unverified");
});

test("pipeline validates complete batch before persistence",async()=>{
 const registry=new ProviderRegistry();
 registry.register({
  id:"mixed_results",
  capabilities:["search"],
  search:async()=>[candidate(),candidate({sourceUrl:"javascript:alert(1)"})]
 });
 registry.enable("mixed_results");
 const store=storeMock();
 const pipeline=createEvidencePipeline({registry,store});
 await assert.rejects(pipeline.search("mixed_results","x"),{code:"UNSAFE_SOURCE_URL"});
 assert.equal(store.count(),0);
});

test("pipeline rejects malformed and oversized provider responses",async()=>{
 const registry=new ProviderRegistry();
 registry.register({id:"bad_shape",capabilities:["search"],search:async()=>({items:[]})});
 registry.enable("bad_shape");
 const pipeline=createEvidencePipeline({registry,store:storeMock(),maxResults:1});
 await assert.rejects(pipeline.search("bad_shape","x"),{code:"INVALID_PROVIDER_RESPONSE"});

 registry.register({
  id:"too_many",
  capabilities:["search"],
  search:async()=>[candidate(),candidate({sourceUrl:"https://supplier.example/2"})]
 });
 registry.enable("too_many");
 await assert.rejects(pipeline.search("too_many","x"),{code:"RESULT_LIMIT_EXCEEDED"});
});

test("evidence fingerprint changes when normalized commercial terms change",()=>{
 const original=normalizeEvidence(candidate());
 const changed=normalizeEvidence(candidate({
  offer:{supplier:"Example",product:"Fasteners",price:13,currency:"USD"}
 }));
 assert.notEqual(original.evidenceHash,changed.evidenceHash);
});

test("registry propagates caller cancellation and rejects the pending request",async()=>{
 const registry=new ProviderRegistry();
 const caller=new AbortController();
 let providerSignal;
 registry.register({
  id:"abortable_provider",
  capabilities:["search"],
  search:async(_query,{signal})=>{
   providerSignal=signal;
   return new Promise(resolve=>signal.addEventListener("abort",()=>resolve("should-not-win"),{once:true}));
  }
 });
 registry.enable("abortable_provider");
 const pending=registry.run("abortable_provider","search","x",{signal:caller.signal,timeoutMs:1000});
 await new Promise(resolve=>setImmediate(resolve));
 caller.abort();
 await assert.rejects(pending,{code:"REQUEST_ABORTED"});
 assert.equal(providerSignal.aborted,true);
});

test("registry rejects an already-aborted caller signal before provider dispatch",async()=>{
 const registry=new ProviderRegistry();
 let calls=0;
 const caller=new AbortController();
 caller.abort();
 registry.register({id:"never_started",capabilities:["search"],search:async()=>{calls++;return [];}});
 registry.enable("never_started");
 await assert.rejects(registry.run("never_started","search","x",{signal:caller.signal}),{code:"REQUEST_ABORTED"});
 assert.equal(calls,0);
});

test("local store addMany deduplicates existing and in-batch evidence in one batch",()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-evidence-"));
 try {
  const store=createLocalStore({filePath:path.join(directory,"evidence.json"),maxRecords:10});
  const first=store.addMany([candidate(),candidate({sourceUrl:"https://supplier.example/second"})]);
  assert.equal(first.length,2);
  assert.equal(first.every(result=>!result.duplicate),true);

  const repeated=store.addMany([
   candidate(),
   candidate({sourceUrl:"https://supplier.example/third"}),
   candidate({sourceUrl:"https://supplier.example/third"})
  ]);
  assert.deepEqual(repeated.map(result=>result.duplicate),[true,false,true]);
  assert.equal(store.count(),3);
 } finally {
  fs.rmSync(directory,{recursive:true,force:true});
 }
});

test("local store validates the entire batch before any write",()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-evidence-"));
 try {
  const filePath=path.join(directory,"evidence.json");
  const store=createLocalStore({filePath});
  assert.throws(
   ()=>store.addMany([candidate(),candidate({sourceUrl:"javascript:alert(1)"})]),
   {code:"UNSAFE_SOURCE_URL"}
  );
  assert.equal(fs.existsSync(filePath),false);
  assert.equal(store.count(),0);
 } finally {
  fs.rmSync(directory,{recursive:true,force:true});
 }
});

test("local store rejects a batch larger than its retention capacity",()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-evidence-"));
 try {
  const filePath=path.join(directory,"evidence.json");
  const store=createLocalStore({filePath,maxRecords:1});
  assert.throws(
   ()=>store.addMany([candidate(),candidate({sourceUrl:"https://supplier.example/second"})]),
   {code:"BATCH_EXCEEDS_RETENTION_LIMIT"}
  );
  assert.equal(fs.existsSync(filePath),false);
  assert.equal(store.count(),0);
 } finally {
  fs.rmSync(directory,{recursive:true,force:true});
 }
});

test("local store refuses records whose persisted evidence hash no longer matches",()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-evidence-"));
 try {
  const filePath=path.join(directory,"evidence.json");
  const store=createLocalStore({filePath});
  store.add(candidate());
  const state=JSON.parse(fs.readFileSync(filePath,"utf8"));
  state.records[0].selectedText="tampered evidence";
  fs.writeFileSync(filePath,JSON.stringify(state),{encoding:"utf8",mode:0o600});
  assert.throws(()=>store.list(),{code:"STORE_CORRUPT"});
 } finally {
  fs.rmSync(directory,{recursive:true,force:true});
 }
});

if(process.platform!=="win32") {
 test("local store refuses a symlink path",()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-evidence-"));
  try {
   const targetPath=path.join(directory,"target.json");
   const linkPath=path.join(directory,"linked.json");
   createLocalStore({filePath:targetPath}).add(candidate());
   fs.symlinkSync(targetPath,linkPath);
   assert.throws(()=>createLocalStore({filePath:linkPath}).count(),{code:"STORE_SYMLINK"});
  } finally {
   fs.rmSync(directory,{recursive:true,force:true});
  }
 });
}

test("local store leaves the previous committed file intact when atomic rename fails",()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-evidence-"));
 const filePath=path.join(directory,"evidence.json");
 const store=createLocalStore({filePath});
 const original=store.add(candidate());
 const before=fs.readFileSync(filePath,"utf8");
 const originalRename=fs.renameSync;
 try {
  fs.renameSync=function(){
   const error=new Error("simulated rename failure");
   error.code="EIO";
   throw error;
  };
  assert.throws(
   ()=>store.add(candidate({sourceUrl:"https://supplier.example/second"})),
   {code:"EIO"}
  );
 } finally {
  fs.renameSync=originalRename;
 }
 try {
  assert.equal(fs.readFileSync(filePath,"utf8"),before);
  assert.equal(store.count(),1);
  assert.equal(store.getById(original.record.id).id,original.record.id);
  assert.equal(fs.readdirSync(directory).some(name=>name.endsWith(".tmp")),false);
 } finally {
  fs.rmSync(directory,{recursive:true,force:true});
 }
});

test("pipeline cancellation after provider resolution still prevents persistence",async()=>{
 const caller=new AbortController();
 let resolveProvider;
 const registry={
  run(){return new Promise(resolve=>{resolveProvider=resolve;});}
 };
 const store=storeMock();
 const pipeline=createEvidencePipeline({registry,store});
 const pending=pipeline.search("late_abort_provider","x",{signal:caller.signal});
 resolveProvider([candidate()]);
 caller.abort();
 await assert.rejects(pending,{code:"REQUEST_ABORTED"});
 assert.equal(store.count(),0);
});

test("pipeline rejects a malformed addMany result contract",async()=>{
 const registry={run:async()=>[candidate()]};
 const store={addMany:()=>[{record:{id:"bad",evidenceHash:"bad"},duplicate:false}],count:()=>0};
 const pipeline=createEvidencePipeline({registry,store});
 await assert.rejects(pipeline.search("malformed_store","x"),{code:"STORE_BATCH_CONTRACT_VIOLATION"});
});

test("pipeline cancellation leaves evidence store unchanged",async()=>{
 const registry=new ProviderRegistry();
 const caller=new AbortController();
 registry.register({
  id:"cancelled_search",
  capabilities:["search"],
  search:async()=>{
   caller.abort();
   return [candidate()];
  }
 });
 registry.enable("cancelled_search");
 const store=storeMock();
 const pipeline=createEvidencePipeline({registry,store});
 await assert.rejects(pipeline.search("cancelled_search","x",{signal:caller.signal}),{code:"REQUEST_ABORTED"});
 assert.equal(store.count(),0);
});


test("local store serializes concurrent writers across separate Node processes",async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-evidence-lock-"));
 try {
  const filePath=path.join(directory,"evidence.json");
  const store=createLocalStore({filePath});
  const childSource=[
   'const {createLocalStore}=require('+JSON.stringify(require.resolve("./store"))+');',
   'const store=createLocalStore({filePath:process.argv[1],lockTimeoutMs:10000});',
   'const n=Number(process.argv[2]);',
   'store.add({title:"Concurrent "+n,sourceUrl:"https://supplier.example/item/"+n,selectedText:"offer "+n});'
  ].join("");
  const children=Array.from({length:8},(_,index)=>new Promise((resolve,reject)=>{
   const child=spawn(process.execPath,["-e",childSource,filePath,String(index)],{stdio:["ignore","pipe","pipe"]});
   let stderr="";
   child.stderr.setEncoding("utf8");
   child.stderr.on("data",chunk=>{stderr+=chunk;});
   child.on("error",reject);
   child.on("close",code=>{
    if(code===0) resolve();
    else reject(new Error("writer process failed ("+code+"): "+stderr));
   });
  }));
  await Promise.all(children);
  assert.equal(store.count(),8);
  assert.equal(store.list(20).length,8);
  assert.equal(fs.existsSync(filePath+".lock"),false);
 } finally {
  fs.rmSync(directory,{recursive:true,force:true});
 }
});

test("local store exposes a deterministic integrity snapshot and detects state changes",()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-evidence-digest-"));
 try {
  const store=createLocalStore({filePath:path.join(directory,"evidence.json")});
  const empty=store.integritySnapshot();
  assert.equal(empty.valid,true);
  assert.equal(empty.algorithm,"sha256");
  assert.equal(empty.records,0);
  assert.match(empty.digest,/^[a-f0-9]{64}$/);
  assert.equal(store.integritySnapshot().digest,empty.digest);
  store.add(candidate());
  const populated=store.integritySnapshot();
  assert.equal(populated.records,1);
  assert.notEqual(populated.digest,empty.digest);
 } finally {
  fs.rmSync(directory,{recursive:true,force:true});
 }
});

test("local store fails closed when writer lock is already held",()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-evidence-busy-"));
 try {
  const filePath=path.join(directory,"evidence.json");
  const store=createLocalStore({filePath,lockTimeoutMs:0});
  fs.writeFileSync(filePath+".lock",JSON.stringify({
   version:1,pid:process.pid,hostname:os.hostname(),token:"held-by-test"
  }),{mode:0o600});
  assert.throws(()=>store.add(candidate()),{code:"STORE_LOCK_TIMEOUT"});
  assert.equal(fs.existsSync(filePath),false);
 } finally {
  fs.rmSync(directory,{recursive:true,force:true});
 }
});


test("caller-supplied evidence IDs cannot create duplicate primary keys", () => {
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-evidence-id-"));
 try {
  const store=createLocalStore({filePath:path.join(directory,"evidence.json")});
  const first=store.add(candidate({id:"attacker-fixed-id"}));
  const second=store.add(candidate({id:"attacker-fixed-id",sourceUrl:"https://supplier.example/different"}));
  assert.notEqual(first.record.id,second.record.id);
  assert.equal(store.count(),2);
  assert.equal(store.integritySnapshot().valid,true);
 } finally {
  fs.rmSync(directory,{recursive:true,force:true});
 }
});


test("async store writes serialize independent callers without blocking lock wait", async () => {
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-async-store-"));
 try {
  const filePath=path.join(directory,"evidence.json");
  const first=createLocalStore({filePath,lockTimeoutMs:500,lockPollMs:5});
  const second=createLocalStore({filePath,lockTimeoutMs:500,lockPollMs:5});
  const results=await Promise.all([
   first.addManyAsync([candidate({sourceUrl:"https://supplier.example/async-1"})]),
   second.addManyAsync([candidate({sourceUrl:"https://supplier.example/async-2"})])
  ]);
  assert.equal(results.flat().length,2);
  assert.equal(first.count(),2);

  const lockPath=filePath+".lock";
  fs.writeFileSync(lockPath,JSON.stringify({version:1,pid:process.pid,hostname:os.hostname(),token:"held"}),{mode:0o600});
  const waiting=createLocalStore({filePath,lockTimeoutMs:80,lockPollMs:5});
  let eventLoopProgress=false;
  const pending=waiting.addAsync(candidate({sourceUrl:"https://supplier.example/async-wait"}));
  await new Promise(resolve=>setImmediate(()=>{eventLoopProgress=true;resolve();}));
  assert.equal(eventLoopProgress,true);
  await assert.rejects(pending,{code:"STORE_LOCK_TIMEOUT"});
  fs.unlinkSync(lockPath);
 } finally {
  fs.rmSync(directory,{recursive:true,force:true});
 }
});


test("writer lock diagnostics distinguish active, stale-candidate and malformed locks without deleting them", () => {
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-lock-inspect-"));
 try {
  const filePath=path.join(directory,"evidence.json");
  const store=createLocalStore({filePath});
  assert.deepEqual(store.inspectLock(),{locked:false,state:"unlocked",recoveryAllowed:false});
  const lockPath=filePath+".lock";
  fs.writeFileSync(lockPath,JSON.stringify({
   version:1,pid:process.pid,hostname:os.hostname(),token:"private-token",acquiredAt:new Date().toISOString()
  }),{mode:0o600});
  const active=store.inspectLock();
  assert.equal(active.locked,true);
  assert.equal(active.state,"active");
  assert.equal(active.owner.processState,"alive");
  assert.equal("token" in active.owner,false);
  assert.equal(active.recoveryAllowed,false);
  fs.writeFileSync(lockPath,JSON.stringify({
   version:1,pid:2147483647,hostname:os.hostname(),token:"private-token",acquiredAt:new Date().toISOString()
  }),{mode:0o600});
  const stale=store.inspectLock();
  assert.equal(stale.state,"stale-candidate");
  assert.equal(stale.recoveryAllowed,false);
  assert.equal(fs.existsSync(lockPath),true);
  fs.writeFileSync(lockPath,"not-json",{mode:0o600});
  assert.equal(store.inspectLock().state,"invalid");
  assert.equal(fs.existsSync(lockPath),true);
 } finally {
  fs.rmSync(directory,{recursive:true,force:true});
 }
});


test("writer lock diagnostics detect PID reuse using process start identity", t => {
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-lock-pid-reuse-"));
 try {
  const filePath=path.join(directory,"evidence.json");
  const store=createLocalStore({filePath});
  const lockPath=filePath+".lock";
  let currentStartToken = null;
  try {
   const stat=fs.readFileSync("/proc/"+process.pid+"/stat","utf8");
   const close=stat.lastIndexOf(")");
   const fields=stat.slice(close+1).trim().split(/\\s+/);
   currentStartToken=fields[19] || null;
  } catch {}
  if (!currentStartToken) {
   t.skip("procfs process start identity is unavailable on this runner");
   return;
  }
  fs.writeFileSync(lockPath,JSON.stringify({
   version:2,pid:process.pid,hostname:os.hostname(),processStartToken:"0",
   token:"01234567-89ab-cdef-0123-456789abcdef",acquiredAt:new Date().toISOString()
  }),{mode:0o600});
  const result=store.inspectLock();
  assert.equal(result.state,"stale-candidate");
  assert.equal(result.owner.processState,"not-running");
  assert.equal(result.recoveryAllowed,false);
  assert.equal(fs.existsSync(lockPath),true);
  fs.writeFileSync(lockPath,JSON.stringify({
   version:2,pid:process.pid,hostname:os.hostname(),processStartToken:null,
   token:"01234567-89ab-cdef-0123-456789abcdef",acquiredAt:"not-a-date"
  }),{mode:0o600});
  assert.equal(store.inspectLock().state,"invalid");
 } finally {
  fs.rmSync(directory,{recursive:true,force:true});
 }
});
