"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {ProviderRegistry}=require("./provider-registry");
const {createEvidencePipeline}=require("./evidence-pipeline");
const {normalizeEvidence}=require("./index");\nconst {createLocalStore}=require("./store");\nconst fs=require("node:fs");\nconst os=require("node:os");\nconst path=require("node:path");
function candidate(overrides={}) { return {title:"Supplier offer",sourceUrl:"https://supplier.example/item",selectedText:"Fasteners price 12.50 USD",offer:{supplier:"Example",product:"Fasteners",price:12.5,currency:"USD"},...overrides}; }
function storeMock(){const records=[];return {addMany(inputs){const prepared=inputs.map(normalizeEvidence);const known=new Map(records.map(x=>[x.evidenceHash,x]));const results=[];for(const r of prepared){const old=known.get(r.evidenceHash);if(old){results.push({record:old,duplicate:true});}else{known.set(r.evidenceHash,r);records.push(r);results.push({record:r,duplicate:false});}}return results.map(x=>({...x,count:records.length}));},count(){return records.length;}};}
test("provider registration is disabled by default and validates contract",async()=>{
 const r=new ProviderRegistry();
 assert.throws(()=>r.register({id:"specstream",capabilities:["search"]}),{code:"PROVIDER_METHOD_MISSING"});
 r.register({id:"specstream",capabilities:["search"],search:async()=>[]});
 await assert.rejects(r.run("specstream","search","x"),{code:"PROVIDER_DISABLED"});
});
test("registry dispatches enabled providers with AbortSignal",async()=>{
 const r=new ProviderRegistry();let signal;
 r.register({id:"local_search",capabilities:["search"],search:async(q,c)=>{signal=c.signal;return q;}});
 r.enable("local_search");assert.equal(await r.run("local_search","search","bearing"),"bearing");assert.ok(signal instanceof AbortSignal);
});
test("registry enforces capability and timeout",async()=>{
 const r=new ProviderRegistry();r.register({id:"slow_provider",capabilities:["search"],search:()=>new Promise(()=>{})});r.enable("slow_provider");
 await assert.rejects(r.run("slow_provider","search","x",{timeoutMs:5}),{code:"PROVIDER_TIMEOUT"});
 await assert.rejects(r.run("slow_provider","extract",[]),{code:"CAPABILITY_UNSUPPORTED"});
});
test("pipeline stores provenance and deduplicates",async()=>{
 const r=new ProviderRegistry();r.register({id:"local_search",capabilities:["search"],search:async()=>[candidate()]});r.enable("local_search");
 const p=createEvidencePipeline({registry:r,store:storeMock()});const a=await p.search("local_search","fasteners");const b=await p.search("local_search","fasteners");
 assert.equal(a.stored,1);assert.equal(b.duplicates,1);assert.equal(a.evidence[0].provider.id,"local_search");assert.equal(a.evidence[0].sourceTrust,"unverified");
});
test("pipeline validates complete batch before persistence",async()=>{
 const r=new ProviderRegistry();r.register({id:"mixed_results",capabilities:["search"],search:async()=>[candidate(),candidate({sourceUrl:"javascript:alert(1)"})]});r.enable("mixed_results");
 const s=storeMock(),p=createEvidencePipeline({registry:r,store:s});await assert.rejects(p.search("mixed_results","x"),{code:"UNSAFE_SOURCE_URL"});assert.equal(s.count(),0);
});
test("pipeline rejects malformed and oversized provider responses",async()=>{
 const r=new ProviderRegistry();r.register({id:"bad_shape",capabilities:["search"],search:async()=>({items:[]})});r.enable("bad_shape");
 const p=createEvidencePipeline({registry:r,store:storeMock(),maxResults:1});await assert.rejects(p.search("bad_shape","x"),{code:"INVALID_PROVIDER_RESPONSE"});
 r.register({id:"too_many",capabilities:["search"],search:async()=>[candidate(),candidate({sourceUrl:"https://supplier.example/2"})]});r.enable("too_many");
 await assert.rejects(p.search("too_many","x"),{code:"RESULT_LIMIT_EXCEEDED"});
});

test("evidence fingerprint changes when normalized commercial terms change",()=>{
 const original=normalizeEvidence(candidate());
 const changed=normalizeEvidence(candidate({offer:{supplier:"Example",product:"Fasteners",price:13,currency:"USD"}}));
 assert.notEqual(original.evidenceHash,changed.evidenceHash);
});

test("registry propagates caller cancellation and rejects the pending request",async()=>{
 const r=new ProviderRegistry();const caller=new AbortController();let providerSignal;
 r.register({id:"abortable_provider",capabilities:["search"],search:async(_query,{signal})=>{
  providerSignal=signal;
  return new Promise(resolve=>signal.addEventListener("abort",()=>resolve("should-not-win"),{once:true}));
 }});
 r.enable("abortable_provider");
 const pending=r.run("abortable_provider","search","x",{signal:caller.signal,timeoutMs:1000});
 await new Promise(resolve=>setImmediate(resolve));
 caller.abort();
 await assert.rejects(pending,{code:"REQUEST_ABORTED"});
 assert.equal(providerSignal.aborted,true);
});
test("registry rejects an already-aborted caller signal before provider dispatch",async()=>{
 const r=new ProviderRegistry();let calls=0;const caller=new AbortController();caller.abort();
 r.register({id:"never_started",capabilities:["search"],search:async()=>{calls++;return [];}});
 r.enable("never_started");
 await assert.rejects(r.run("never_started","search","x",{signal:caller.signal}),{code:"REQUEST_ABORTED"});
 assert.equal(calls,0);
});

test("local store addMany deduplicates existing and in-batch evidence in one batch",()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-evidence-"));
 try {
  const store=createLocalStore({filePath:path.join(dir,"evidence.json"),maxRecords:10});
  const first=store.addMany([candidate(),candidate({sourceUrl:"https://supplier.example/second"})]);
  assert.equal(first.length,2);assert.equal(first.every(x=>!x.duplicate),true);
  const repeated=store.addMany([candidate(),candidate({sourceUrl:"https://supplier.example/third"}),candidate({sourceUrl:"https://supplier.example/third"})]);
  assert.deepEqual(repeated.map(x=>x.duplicate),[true,false,true]);
  assert.equal(store.count(),3);
 } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
test("local store addMany validates the entire batch before any write",()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-evidence-"));
 try {
  const filePath=path.join(dir,"evidence.json");
  const store=createLocalStore({filePath});
  assert.throws(()=>store.addMany([candidate(),candidate({sourceUrl:"javascript:alert(1)"})]),{code:"UNSAFE_SOURCE_URL"});
  assert.equal(fs.existsSync(filePath),false);
  assert.equal(store.count(),0);
 } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
test("pipeline cancellation leaves evidence store unchanged",async()=>{
 const r=new ProviderRegistry();const caller=new AbortController();
 r.register({id:"cancelled_search",capabilities:["search"],search:async()=>{
  caller.abort();
  return [candidate()];
 }});
 r.enable("cancelled_search");
 const s=storeMock(),p=createEvidencePipeline({registry:r,store:s});
 await assert.rejects(p.search("cancelled_search","x",{signal:caller.signal}),{code:"REQUEST_ABORTED"});
 assert.equal(s.count(),0);
});
