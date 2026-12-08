"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {createOwnerAuthorization,createOwnerRequestEnvelope}=require("./owner-authorization");
const {signEnvelope}=require("./device-signatures");
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-owner-auth-"));
 const pair=crypto.generateKeyPairSync("ed25519");
 const privateKeyPem=pair.privateKey.export({type:"pkcs8",format:"pem"});
 const ownerPublicKeyPem=pair.publicKey.export({type:"spki",format:"pem"});
 const auth=createOwnerAuthorization({dbPath:path.join(dir,"owner.sqlite"),ownerPublicKeyPem,now:()=>10_000});
 t.after(()=>{try{auth.close();}catch{}fs.rmSync(dir,{recursive:true,force:true});});
 return {auth,privateKeyPem,ownerPublicKeyPem};
}
function request(f,overrides={}){
 const method="POST",path="/api/x10/pairing/approve",rawBody=Buffer.from('{"challengeId":"abc"}'),bodySha256=crypto.createHash("sha256").update(rawBody).digest("hex");
 const envelope=createOwnerRequestEnvelope({ownerPublicKeyPem:f.ownerPublicKeyPem,method,path,bodySha256,issuedAtMs:9_000,expiresAtMs:20_000,...overrides});
 return {envelope,signature:signEnvelope(envelope,f.privateKeyPem,"OWNER_AUTH"),method,path,rawBody,nowMs:10_000};
}
test("authorizes only a correctly signed request bound to method, path and raw-body digest",t=>{
 const f=fixture(t);const r=request(f);
 const result=f.auth.authorize(r);
 assert.equal(result.authorized,true);assert.match(result.ownerId,/^ed25519:[a-f0-9]{64}$/);
});
test("rejects signature tampering, request-target mismatch and body substitution",t=>{
 const f=fixture(t);const r=request(f);
 assert.throws(()=>f.auth.authorize({...r,method:"DELETE"}),{code:"OWNER_REQUEST_BINDING_MISMATCH"});
 assert.throws(()=>f.auth.authorize({...r,rawBody:Buffer.from("different body")}),{code:"OWNER_REQUEST_BINDING_MISMATCH"});
 assert.throws(()=>f.auth.authorize({...r,signature:(r.signature[0] === "A" ? "B" : "A")+r.signature.slice(1)}),{code:"OWNER_SIGNATURE_INVALID"});
});
test("durably rejects replay after reopening the SQLite ledger",t=>{
 const f=fixture(t);const r=request(f);f.auth.authorize(r);f.auth.close();
 const reopened=createOwnerAuthorization({dbPath:f.auth.file,ownerPublicKeyPem:f.ownerPublicKeyPem,now:()=>10_000});
 try{assert.throws(()=>reopened.authorize(r),{code:"OWNER_REQUEST_REPLAY"});}finally{reopened.close();}
});
test("rejects expired, overlong, malformed and foreign-owner envelopes",t=>{
 const f=fixture(t);
 assert.throws(()=>f.auth.authorize(request(f,{expiresAtMs:10_000})),{code:"OWNER_REQUEST_EXPIRED_OR_INVALID"});
 assert.throws(()=>f.auth.authorize(request(f,{expiresAtMs:50_000})),{code:"OWNER_REQUEST_EXPIRED_OR_INVALID"});
 const other=crypto.generateKeyPairSync("ed25519");
 const foreign=createOwnerRequestEnvelope({ownerPublicKeyPem:other.publicKey.export({type:"spki",format:"pem"}),method:"POST",path:"/api/x10/pairing/approve",bodySha256:"a".repeat(64),issuedAtMs:9_000,expiresAtMs:20_000});
 assert.throws(()=>f.auth.authorize({...request(f),envelope:foreign}),{code:"OWNER_ENVELOPE_BINDING_INVALID"});
});
test("health exposes the pinned key fingerprint without exposing private material",t=>{
 const f=fixture(t);const health=f.auth.health();
 assert.equal(health.backend,"sqlite");assert.match(health.ownerKeyId,/^[a-f0-9]{64}$/);
 assert.equal(Object.hasOwn(health,"privateKeyPem"),false);
});

test("rejects a private key where a pinned public key is required",t=>{
 const f=fixture(t);
 assert.throws(()=>createOwnerAuthorization({dbPath:path.join(os.tmpdir(),"owner-private-must-not-open.sqlite"),ownerPublicKeyPem:f.privateKeyPem}),{code:"OWNER_PUBLIC_KEY_INVALID"});
});
test("rejects a mismatched pinned fingerprint and invalid ledger capacity",t=>{
 const f=fixture(t);
 assert.throws(()=>createOwnerAuthorization({dbPath:path.join(os.tmpdir(),"owner-fingerprint-must-not-open.sqlite"),ownerPublicKeyPem:f.ownerPublicKeyPem,expectedOwnerKeyId:"0".repeat(64)}),{code:"OWNER_KEY_FINGERPRINT_MISMATCH"});
 assert.throws(()=>createOwnerAuthorization({dbPath:path.join(os.tmpdir(),"owner-limit-must-not-open.sqlite"),ownerPublicKeyPem:f.ownerPublicKeyPem,maxLedgerRows:0}),{code:"OWNER_LEDGER_LIMIT_INVALID"});
});
test("bounds replay ledger growth and fails closed when full",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-owner-cap-"));
 const pair=crypto.generateKeyPairSync("ed25519");
 const ownerPublicKeyPem=pair.publicKey.export({type:"spki",format:"pem"});
 const privateKeyPem=pair.privateKey.export({type:"pkcs8",format:"pem"});
 const auth=createOwnerAuthorization({dbPath:path.join(dir,"owner.sqlite"),ownerPublicKeyPem,maxLedgerRows:1,now:()=>10_000});
 t.after(()=>{try{auth.close();}catch{}fs.rmSync(dir,{recursive:true,force:true});});
 const rawBody=Buffer.from("{}"),bodySha256=crypto.createHash("sha256").update(rawBody).digest("hex");
 const make=(requestId)=>{const envelope=createOwnerRequestEnvelope({ownerPublicKeyPem,requestId,method:"POST",path:"/api/x10/pairing/approve",bodySha256,issuedAtMs:9_000,expiresAtMs:20_000});return {envelope,signature:signEnvelope(envelope,privateKeyPem,"OWNER_AUTH"),method:"POST",path:"/api/x10/pairing/approve",rawBody,nowMs:10_000};};
 auth.authorize(make(crypto.randomUUID()));
 assert.throws(()=>auth.authorize(make(crypto.randomUUID())),{code:"OWNER_LEDGER_CAPACITY"});
});
