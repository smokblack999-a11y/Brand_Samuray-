"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {createDeviceTrustStore}=require("./device-trust-store");
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-pairing-abuse-")),file=path.join(dir,"device.sqlite"),a=createDeviceTrustStore(file),b=createDeviceTrustStore(file);
 t.after(()=>{try{a.close()}catch{}try{b.close()}catch{}fs.rmSync(dir,{recursive:true,force:true})});return {a,b,file,dir};
}
test("caps pending pairing challenges per owner and expires stale challenges transactionally",t=>{
 const {a,b}=fixture(t),ownerId="ed25519:owner";
 const first=a.createPairingChallenge({ownerId,nowMs:1000,ttlMs:30000});
 a.createPairingChallenge({ownerId,nowMs:1001,ttlMs:30000});
 a.createPairingChallenge({ownerId,nowMs:1002,ttlMs:30000});
 assert.throws(()=>b.createPairingChallenge({ownerId,nowMs:1003,ttlMs:30000}),{code:"PAIRING_PENDING_LIMIT"});
 const next=b.createPairingChallenge({ownerId,nowMs:31000,ttlMs:30000});
 assert.ok(next.challengeId);
 assert.equal(a.getPairingChallenge(first.challengeId).status,"EXPIRED");
});
test("limits owner challenge issuance to ten per fifteen minutes across SQLite instances",t=>{
 const {a,b}=fixture(t),ownerId="ed25519:owner";
 for(let i=0;i<10;i++){
  const now=1000+i*30000;
  (i%2?a:b).createPairingChallenge({ownerId,nowMs:now,ttlMs:30000});
 }
 assert.throws(()=>a.createPairingChallenge({ownerId,nowMs:301000,ttlMs:30000}),{code:"PAIRING_RATE_LIMITED"});
});
test("persists issuance limits across trust-store reopen",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-pairing-reopen-")),file=path.join(dir,"device.sqlite"),store=createDeviceTrustStore(file);
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 for(let i=0;i<10;i++)store.createPairingChallenge({ownerId:"owner",nowMs:1000+i*30000,ttlMs:30000});
 store.close();
 const reopened=createDeviceTrustStore(file);
 try{assert.throws(()=>reopened.createPairingChallenge({ownerId:"owner",nowMs:301000,ttlMs:30000}),{code:"PAIRING_RATE_LIMITED"})}finally{reopened.close()}
});
test("fails closed when pairing issuance clock moves backwards",t=>{
 const {a}=fixture(t);a.createPairingChallenge({ownerId:"owner",nowMs:100000,ttlMs:30000});
 assert.throws(()=>a.createPairingChallenge({ownerId:"owner",nowMs:99999,ttlMs:30000}),{code:"PAIRING_CLOCK_ROLLBACK"});
});
