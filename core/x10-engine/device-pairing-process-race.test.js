"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {spawn}=require("node:child_process");
const {DatabaseSync}=require("node:sqlite");
const {createDeviceTrustStore}=require("./device-trust-store");

test("four independent Node processes cannot exceed the three-challenge owner cap",async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-pairing-process-race-"));
 const dbPath=path.join(dir,"device.sqlite");
 const gatePath=path.join(dir,"start.gate");
 const payloadPath=path.join(dir,"input.json");
 const ownerId="ed25519:pairing-race-owner";
 const bootstrap=createDeviceTrustStore(dbPath);
 bootstrap.close();
 fs.writeFileSync(payloadPath,JSON.stringify({dbPath,ownerId,nowMs:50_000,ttlMs:120_000}),{mode:0o600});
 const childSource=[
  "const fs=require('node:fs');",
  "const {createDeviceTrustStore}=require('./device-trust-store');",
  "const input=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));",
  "const store=createDeviceTrustStore(input.dbPath);",
  "fs.writeFileSync(process.argv[2],'ready');",
  "const gate=process.argv[3];",
  "const wait=new Int32Array(new SharedArrayBuffer(4));",
  "const deadline=Date.now()+15000;",
  "while(!fs.existsSync(gate)){if(Date.now()>deadline)throw new Error('BARRIER_TIMEOUT');Atomics.wait(wait,0,0,5);}",
  "try{const challenge=store.createPairingChallenge({ownerId:input.ownerId,nowMs:input.nowMs,ttlMs:input.ttlMs});process.stdout.write(JSON.stringify({outcome:'accepted',challengeId:challenge.challengeId}));}",
  "catch(error){process.stdout.write(JSON.stringify({outcome:'rejected',code:error.code||'UNEXPECTED_ERROR'}));}",
  "finally{store.close();}"
 ].join("");
 const children=[];
 t.after(()=>{
  for(const item of children){try{item.child.kill("SIGKILL")}catch{}}
  fs.rmSync(dir,{recursive:true,force:true});
 });
 const launch=index=>new Promise((resolve,reject)=>{
  const readyPath=path.join(dir,"child-"+index+".ready");
  const child=spawn(process.execPath,["-e",childSource,payloadPath,readyPath,gatePath],{cwd:__dirname});
  let stdout="",stderr="";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data",chunk=>stdout+=chunk);
  child.stderr.on("data",chunk=>stderr+=chunk);
  child.on("error",reject);
  child.on("close",code=>{
   if(code!==0)return reject(new Error("child process failed: "+stderr+" "+stdout));
   try{resolve(JSON.parse(stdout))}catch(error){reject(new Error("invalid child output: "+stdout+" "+stderr))}
  });
  children.push({child,readyPath});
 });
 const resultsPromise=Promise.all([launch(1),launch(2),launch(3),launch(4)]);
 const deadline=Date.now()+20000;
 while(children.length!==4||!children.every(item=>fs.existsSync(item.readyPath))){
  if(Date.now()>deadline)throw new Error("CHILD_PROCESSES_NOT_READY");
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 fs.writeFileSync(gatePath,"go");
 const results=await resultsPromise;
 assert.equal(results.filter(item=>item.outcome==="accepted").length,3,JSON.stringify(results));
 assert.equal(results.filter(item=>item.outcome==="rejected"&&item.code==="PAIRING_PENDING_LIMIT").length,1,JSON.stringify(results));
 const db=new DatabaseSync(dbPath);
 try{
  const pending=Number(db.prepare("SELECT COUNT(*) AS count FROM pairing_challenges WHERE owner_id=? AND status IN ('PENDING','PROOF_VERIFIED')").get(ownerId).count);
  const issued=Number(db.prepare("SELECT issued_count FROM pairing_challenge_limits WHERE owner_id=?").get(ownerId).issued_count);
  assert.equal(pending,3);
  assert.equal(issued,3);
 }finally{db.close()}
});
