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
 const foreignRawBody=Buffer.from('{"challengeId":"abc"}');
 const foreign=createOwnerRequestEnvelope({ownerPublicKeyPem:other.publicKey.export({type:"spki",format:"pem"}),method:"POST",path:"/api/x10/pairing/approve",bodySha256:crypto.createHash("sha256").update(foreignRawBody).digest("hex"),issuedAtMs:9_000,expiresAtMs:20_000});
 assert.throws(()=>f.auth.authorize({...request(f),envelope:foreign,rawBody:foreignRawBody}),{code:"OWNER_KEY_NOT_ACTIVE"});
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

function rotationEnvelope(currentOwnerKeyId,newOwnerPublicKeyPem,rotationId=crypto.randomUUID()){
 const {publicKeyInfo}=require("./owner-authorization");
 return {schema:"samurai-owner-key-rotation/v1",audience:"samurai-core-owner-key-rotation/v1",rotationId,currentOwnerKeyId,newOwnerKeyId:publicKeyInfo(newOwnerPublicKeyPem).keyId,issuedAtMs:9_000,expiresAtMs:200_000};
}
function activationEnvelope(rotation,issuedAtMs=9_000,expiresAtMs=200_000){
 return {schema:"samurai-owner-key-activation/v1",audience:"samurai-core-owner-key-rotation/v1",rotationId:rotation.rotationId,currentOwnerKeyId:rotation.currentOwnerKeyId,newOwnerKeyId:rotation.newOwnerKeyId,issuedAtMs,expiresAtMs};
}
test("stages a rotation only with current-owner authorization and new-key proof of possession",t=>{
 const f=fixture(t),next=crypto.generateKeyPairSync("ed25519");
 const newPublic=next.publicKey.export({type:"spki",format:"pem"}),newPrivate=next.privateKey.export({type:"pkcs8",format:"pem"});
 const rotation=rotationEnvelope(f.auth.health().ownerKeyId,newPublic);
 assert.throws(()=>f.auth.stageKeyRotation({envelope:rotation,currentOwnerSignature:"",newOwnerPublicKeyPem:newPublic,newOwnerProofSignature:"",nowMs:10_000}),{code:"OWNER_ROTATION_SIGNATURE_INVALID"});
 const result=f.auth.stageKeyRotation({envelope:rotation,currentOwnerSignature:signEnvelope(rotation,f.privateKeyPem,"OWNER_KEY_ROTATION"),newOwnerPublicKeyPem:newPublic,newOwnerProofSignature:signEnvelope(rotation,newPrivate,"OWNER_KEY_ROTATION"),nowMs:10_000});
 assert.equal(result.state,"PENDING");assert.equal(f.auth.health().ownerKeyId,rotation.currentOwnerKeyId);
});
test("activation atomically revokes old owner and activates new key; survives restart",t=>{
 const f=fixture(t),next=crypto.generateKeyPairSync("ed25519");
 const newPublic=next.publicKey.export({type:"spki",format:"pem"}),newPrivate=next.privateKey.export({type:"pkcs8",format:"pem"});
 const rotation=rotationEnvelope(f.auth.health().ownerKeyId,newPublic);
 f.auth.stageKeyRotation({envelope:rotation,currentOwnerSignature:signEnvelope(rotation,f.privateKeyPem,"OWNER_KEY_ROTATION"),newOwnerPublicKeyPem:newPublic,newOwnerProofSignature:signEnvelope(rotation,newPrivate,"OWNER_KEY_ROTATION"),nowMs:10_000});
 const activation=activationEnvelope(rotation);
 const activated=f.auth.activateKeyRotation({envelope:activation,ownerSignature:signEnvelope(activation,f.privateKeyPem,"OWNER_KEY_ROTATION"),nowMs:10_000});
 assert.equal(activated.state,"ACTIVATED");assert.equal(f.auth.health().ownerKeyId,rotation.newOwnerKeyId);
 const oldRequest=request(f,{requestId:crypto.randomUUID()});
 assert.throws(()=>f.auth.authorize(oldRequest),{code:"OWNER_KEY_NOT_ACTIVE"});
 f.auth.close();
 const reopened=createOwnerAuthorization({dbPath:f.auth.file,ownerPublicKeyPem:f.ownerPublicKeyPem,now:()=>10_000});
 try{
  assert.equal(reopened.health().ownerKeyId,rotation.newOwnerKeyId);
  const body=Buffer.from("{}"),digest=crypto.createHash("sha256").update(body).digest("hex");
  const envelope=createOwnerRequestEnvelope({ownerPublicKeyPem:newPublic,method:"POST",path:"/api/x10/pairing/approve",bodySha256:digest,issuedAtMs:9_000,expiresAtMs:20_000});
  assert.equal(reopened.authorize({envelope,signature:signEnvelope(envelope,newPrivate,"OWNER_AUTH"),method:"POST",path:"/api/x10/pairing/approve",rawBody:body,nowMs:10_000}).ownerKeyId,rotation.newOwnerKeyId);
  assert.throws(()=>reopened.authorize(oldRequest),{code:"OWNER_KEY_NOT_ACTIVE"});
 }finally{reopened.close();}
});
test("rejects forged new-key proof, expired rotation and duplicate activation",t=>{
 const f=fixture(t),next=crypto.generateKeyPairSync("ed25519"),other=crypto.generateKeyPairSync("ed25519");
 const newPublic=next.publicKey.export({type:"spki",format:"pem"}),newPrivate=next.privateKey.export({type:"pkcs8",format:"pem"});
 const rotation=rotationEnvelope(f.auth.health().ownerKeyId,newPublic);
 const ownerSig=signEnvelope(rotation,f.privateKeyPem,"OWNER_KEY_ROTATION");
 assert.throws(()=>f.auth.stageKeyRotation({envelope:rotation,currentOwnerSignature:ownerSig,newOwnerPublicKeyPem:newPublic,newOwnerProofSignature:signEnvelope(rotation,other.privateKey.export({type:"pkcs8",format:"pem"}),"OWNER_KEY_ROTATION"),nowMs:10_000}),{code:"OWNER_ROTATION_PROOF_INVALID"});
 const expired={...rotation,expiresAtMs:9_999};
 assert.throws(()=>f.auth.stageKeyRotation({envelope:expired,currentOwnerSignature:signEnvelope(expired,f.privateKeyPem,"OWNER_KEY_ROTATION"),newOwnerPublicKeyPem:newPublic,newOwnerProofSignature:signEnvelope(expired,newPrivate,"OWNER_KEY_ROTATION"),nowMs:10_000}),{code:"OWNER_REQUEST_EXPIRED_OR_INVALID"});
 f.auth.stageKeyRotation({envelope:rotation,currentOwnerSignature:ownerSig,newOwnerPublicKeyPem:newPublic,newOwnerProofSignature:signEnvelope(rotation,newPrivate,"OWNER_KEY_ROTATION"),nowMs:10_000});
 const activation=activationEnvelope(rotation);
 const signature=signEnvelope(activation,f.privateKeyPem,"OWNER_KEY_ROTATION");
 f.auth.activateKeyRotation({envelope:activation,ownerSignature:signature,nowMs:10_000});
 assert.throws(()=>f.auth.activateKeyRotation({envelope:activation,ownerSignature:signature,nowMs:10_000}),{code:"OWNER_KEY_NOT_ACTIVE"});
});

test("expires and retains abandoned pending rotations before staging a replacement",t=>{
 const f=fixture(t),first=crypto.generateKeyPairSync("ed25519"),second=crypto.generateKeyPairSync("ed25519");
 const firstPublic=first.publicKey.export({type:"spki",format:"pem"}),firstPrivate=first.privateKey.export({type:"pkcs8",format:"pem"});
 const secondPublic=second.publicKey.export({type:"spki",format:"pem"}),secondPrivate=second.privateKey.export({type:"pkcs8",format:"pem"});
 const firstRotation={...rotationEnvelope(f.auth.health().ownerKeyId,firstPublic),expiresAtMs:15_000};
 f.auth.stageKeyRotation({envelope:firstRotation,currentOwnerSignature:signEnvelope(firstRotation,f.privateKeyPem,"OWNER_KEY_ROTATION"),newOwnerPublicKeyPem:firstPublic,newOwnerProofSignature:signEnvelope(firstRotation,firstPrivate,"OWNER_KEY_ROTATION"),nowMs:10_000});
 const secondRotation={...rotationEnvelope(f.auth.health().ownerKeyId,secondPublic),expiresAtMs:30_000};
 f.auth.stageKeyRotation({envelope:secondRotation,currentOwnerSignature:signEnvelope(secondRotation,f.privateKeyPem,"OWNER_KEY_ROTATION"),newOwnerPublicKeyPem:secondPublic,newOwnerProofSignature:signEnvelope(secondRotation,secondPrivate,"OWNER_KEY_ROTATION"),nowMs:20_000});
 const {DatabaseSync}=require("node:sqlite"),db=new DatabaseSync(f.auth.file);
 try{
  assert.equal(db.prepare("SELECT state FROM owner_key_rotations WHERE rotation_id=?").get(firstRotation.rotationId).state,"EXPIRED");
  assert.equal(db.prepare("SELECT status FROM owner_keys WHERE key_id=?").get(firstRotation.newOwnerKeyId).status,"REVOKED");
 }finally{db.close();}
 const activation={schema:"samurai-owner-key-activation/v1",audience:"samurai-core-owner-key-rotation/v1",rotationId:firstRotation.rotationId,currentOwnerKeyId:firstRotation.currentOwnerKeyId,newOwnerKeyId:firstRotation.newOwnerKeyId,issuedAtMs:19_000,expiresAtMs:25_000};
 assert.throws(()=>f.auth.activateKeyRotation({envelope:activation,ownerSignature:signEnvelope(activation,f.privateKeyPem,"OWNER_KEY_ROTATION"),nowMs:20_000}),{code:"OWNER_ROTATION_NOT_PENDING"});
});

test("fails closed when bootstrap config is not present in the persisted owner-key history",t=>{
 const f=fixture(t),foreign=crypto.generateKeyPairSync("ed25519");
 const foreignPem=foreign.publicKey.export({type:"spki",format:"pem"});
 assert.throws(()=>createOwnerAuthorization({dbPath:f.auth.file,ownerPublicKeyPem:foreignPem}),{code:"OWNER_BOOTSTRAP_KEY_UNKNOWN"});
});
test("creates the owner authorization SQLite file with restrictive permissions",t=>{
 const f=fixture(t);
 const mode=fs.statSync(f.auth.file).mode & 0o777;
 if(process.platform!=="win32")assert.equal(mode,0o600);
});

test("rotation activation leaves exactly one ACTIVE key and a durable ACTIVATED audit row",t=>{
 const f=fixture(t),next=crypto.generateKeyPairSync("ed25519");
 const nextPem=next.publicKey.export({type:"spki",format:"pem"}),nextPrivate=next.privateKey.export({type:"pkcs8",format:"pem"});
 const rotation=rotationEnvelope(f.auth.health().ownerKeyId,nextPem);
 f.auth.stageKeyRotation({envelope:rotation,currentOwnerSignature:signEnvelope(rotation,f.privateKeyPem,"OWNER_KEY_ROTATION"),newOwnerPublicKeyPem:nextPem,newOwnerProofSignature:signEnvelope(rotation,nextPrivate,"OWNER_KEY_ROTATION"),nowMs:10_000});
 const activation=activationEnvelope(rotation);
 f.auth.activateKeyRotation({envelope:activation,ownerSignature:signEnvelope(activation,f.privateKeyPem,"OWNER_KEY_ROTATION"),nowMs:10_000});
 const {DatabaseSync}=require("node:sqlite"),db=new DatabaseSync(f.auth.file);
 try{
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS count FROM owner_keys WHERE status='ACTIVE'").get().count),1);
  assert.equal(db.prepare("SELECT status FROM owner_keys WHERE key_id=?").get(rotation.currentOwnerKeyId).status,"REVOKED");
  assert.equal(db.prepare("SELECT status FROM owner_keys WHERE key_id=?").get(rotation.newOwnerKeyId).status,"ACTIVE");
  assert.equal(db.prepare("SELECT state FROM owner_key_rotations WHERE rotation_id=?").get(rotation.rotationId).state,"ACTIVATED");
 }finally{db.close();}
});


test("independent SQLite authorization instances share one global replay namespace",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-owner-cross-instance-"));
 const dbPath=path.join(dir,"owner.sqlite");
 const pair=crypto.generateKeyPairSync("ed25519");
 const ownerPublicKeyPem=pair.publicKey.export({type:"spki",format:"pem"});
 const privateKeyPem=pair.privateKey.export({type:"pkcs8",format:"pem"});
 const first=createOwnerAuthorization({dbPath,ownerPublicKeyPem,now:()=>10_000});
 const second=createOwnerAuthorization({dbPath,ownerPublicKeyPem,now:()=>10_000});
 t.after(()=>{try{first.close();}catch{}try{second.close();}catch{}fs.rmSync(dir,{recursive:true,force:true});});
 const rawBody=Buffer.from('{"operation":"cross-instance-replay"}');
 const envelope=createOwnerRequestEnvelope({
  ownerPublicKeyPem,
  requestId:crypto.randomUUID(),
  method:"POST",
  path:"/api/x10/pairing/approve",
  bodySha256:crypto.createHash("sha256").update(rawBody).digest("hex"),
  issuedAtMs:9_000,
  expiresAtMs:20_000
 });
 const request={envelope,signature:signEnvelope(envelope,privateKeyPem,"OWNER_AUTH"),method:"POST",path:"/api/x10/pairing/approve",rawBody,nowMs:10_000};
 assert.equal(first.authorize(request).authorized,true);
 assert.throws(()=>second.authorize(request),{code:"OWNER_REQUEST_REPLAY"});
});
