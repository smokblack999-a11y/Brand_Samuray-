"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {createOwnerAuthorization,createOwnerRequestEnvelope}=require("./owner-authorization");
const {signEnvelope}=require("./device-signatures");
const {createOwnerRecovery,createRecoverySetEnvelope,createRecoveryProofEnvelope}=require("./owner-recovery");

function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-owner-recovery-"));
 const dbPath=path.join(dir,"owner.sqlite");
 const owner=crypto.generateKeyPairSync("ed25519");
 const ownerPublicKeyPem=owner.publicKey.export({type:"spki",format:"pem"});
 const ownerPrivateKeyPem=owner.privateKey.export({type:"pkcs8",format:"pem"});
 const auth=createOwnerAuthorization({dbPath,ownerPublicKeyPem,now:()=>10_000});
 const recovery=Array.from({length:3},()=>crypto.generateKeyPairSync("ed25519")).map(pair=>({
  publicKeyPem:pair.publicKey.export({type:"spki",format:"pem"}),
  privateKeyPem:pair.privateKey.export({type:"pkcs8",format:"pem"})
 }));
 const manager=createOwnerRecovery({dbPath,now:()=>10_000});
 t.after(()=>{try{manager.close();}catch{}try{auth.close();}catch{}fs.rmSync(dir,{recursive:true,force:true});});
 return {dbPath,auth,manager,ownerPublicKeyPem,ownerPrivateKeyPem,recovery};
}
function enroll(f){
 const envelope=createRecoverySetEnvelope({ownerKeyId:f.auth.health().ownerKeyId,recoveryPublicKeys:f.recovery.map(k=>k.publicKeyPem),issuedAtMs:9_000,expiresAtMs:20_000});
 return f.manager.enroll({envelope,ownerSignature:signEnvelope(envelope,f.ownerPrivateKeyPem,"OWNER_RECOVERY"),recoveryPublicKeys:f.recovery.map(k=>k.publicKeyPem)});
}
test("enrolls exactly three recovery keys only with active-owner signature",t=>{
 const f=fixture(t);
 assert.throws(()=>f.manager.enroll({recoveryPublicKeys:f.recovery.map(k=>k.publicKeyPem)}),{code:"OWNER_RECOVERY_ENVELOPE_INVALID"});
 const result=enroll(f);
 assert.equal(result.threshold,2);assert.equal(result.total,3);assert.equal(f.manager.health().enrolledKeys,3);
 assert.throws(()=>enroll(f),{code:"OWNER_RECOVERY_SET_ALREADY_ENROLLED"});
});
test("rejects altered recovery set and foreign owner signature",t=>{
 const f=fixture(t);
 const envelope=createRecoverySetEnvelope({ownerKeyId:f.auth.health().ownerKeyId,recoveryPublicKeys:f.recovery.map(k=>k.publicKeyPem),issuedAtMs:9_000,expiresAtMs:20_000});
 const other=crypto.generateKeyPairSync("ed25519");
 assert.throws(()=>f.manager.enroll({envelope,ownerSignature:signEnvelope(envelope,other.privateKey.export({type:"pkcs8",format:"pem"}),"OWNER_RECOVERY"),recoveryPublicKeys:f.recovery.map(k=>k.publicKeyPem)}),{code:"OWNER_RECOVERY_OWNER_AUTH_REQUIRED"});
 enroll(f);
});
test("2-of-3 recovery atomically replaces owner key and survives process restart",t=>{
 const f=fixture(t);enroll(f);
 const challenge=f.manager.createChallenge({nowMs:10_000});
 const next=crypto.generateKeyPairSync("ed25519");
 const nextPublic=next.publicKey.export({type:"spki",format:"pem"});
 const nextPrivate=next.privateKey.export({type:"pkcs8",format:"pem"});
 const proof=createRecoveryProofEnvelope({challenge,newOwnerPublicKeyPem:nextPublic,issuedAtMs:11_000,expiresAtMs:20_000});
 const signatures=f.recovery.slice(0,2).map(key=>({keyId:require("./owner-authorization").publicKeyInfo(key.publicKeyPem).keyId,signature:signEnvelope(proof,key.privateKeyPem,"OWNER_RECOVERY")}));
 const result=f.manager.recover({challenge,proofEnvelope:proof,recoverySignatures:signatures,newOwnerPublicKeyPem:nextPublic,newOwnerProofSignature:signEnvelope(proof,nextPrivate,"OWNER_RECOVERY"),nowMs:11_000});
 assert.equal(result.recovered,true);assert.equal(result.threshold,"2-of-3");
 assert.equal(f.manager.health().pendingChallenges,0);
 const body=Buffer.from("{}"),digest=crypto.createHash("sha256").update(body).digest("hex");
 const requestEnvelope=createOwnerRequestEnvelope({ownerPublicKeyPem:nextPublic,method:"POST",path:"/api/x10/pairing/approve",bodySha256:digest,issuedAtMs:9_000,expiresAtMs:20_000});
 f.auth.close();
 const reopened=createOwnerAuthorization({dbPath:f.dbPath,ownerPublicKeyPem:f.ownerPublicKeyPem,now:()=>12_000});
 try{
  assert.equal(reopened.health().ownerKeyId,result.newOwnerKeyId);
  assert.equal(reopened.authorize({envelope:requestEnvelope,signature:signEnvelope(requestEnvelope,nextPrivate,"OWNER_AUTH"),method:"POST",path:"/api/x10/pairing/approve",rawBody:body,nowMs:12_000}).ownerKeyId,result.newOwnerKeyId);
 }finally{reopened.close();}
});
test("rejects one signer, duplicate signer, forged proof and reused challenge",t=>{
 const f=fixture(t);enroll(f);
 const challenge=f.manager.createChallenge({nowMs:10_000});
 const next=crypto.generateKeyPairSync("ed25519"),other=crypto.generateKeyPairSync("ed25519");
 const nextPublic=next.publicKey.export({type:"spki",format:"pem"}),nextPrivate=next.privateKey.export({type:"pkcs8",format:"pem"});
 const proof=createRecoveryProofEnvelope({challenge,newOwnerPublicKeyPem:nextPublic,issuedAtMs:11_000,expiresAtMs:20_000});
 const keyId=require("./owner-authorization").publicKeyInfo(f.recovery[0].publicKeyPem).keyId;
 const sig=signEnvelope(proof,f.recovery[0].privateKeyPem,"OWNER_RECOVERY");
 assert.throws(()=>f.manager.recover({challenge,proofEnvelope:proof,recoverySignatures:[{keyId,signature:sig}],newOwnerPublicKeyPem:nextPublic,newOwnerProofSignature:signEnvelope(proof,nextPrivate,"OWNER_RECOVERY"),nowMs:11_000}),{code:"OWNER_RECOVERY_PROOF_INVALID"});
 assert.throws(()=>f.manager.recover({challenge,proofEnvelope:proof,recoverySignatures:[{keyId,signature:sig},{keyId,signature:sig}],newOwnerPublicKeyPem:nextPublic,newOwnerProofSignature:signEnvelope(proof,nextPrivate,"OWNER_RECOVERY"),nowMs:11_000}),{code:"OWNER_RECOVERY_THRESHOLD_NOT_MET"});
 const valid=f.recovery.slice(0,2).map(key=>({keyId:require("./owner-authorization").publicKeyInfo(key.publicKeyPem).keyId,signature:signEnvelope(proof,key.privateKeyPem,"OWNER_RECOVERY")}));
 f.manager.recover({challenge,proofEnvelope:proof,recoverySignatures:valid,newOwnerPublicKeyPem:nextPublic,newOwnerProofSignature:signEnvelope(proof,nextPrivate,"OWNER_RECOVERY"),nowMs:11_000});
 assert.throws(()=>f.manager.recover({challenge,proofEnvelope:proof,recoverySignatures:valid,newOwnerPublicKeyPem:nextPublic,newOwnerProofSignature:signEnvelope(proof,nextPrivate,"OWNER_RECOVERY"),nowMs:11_000}),{code:"OWNER_RECOVERY_CHALLENGE_USED_OR_EXPIRED"});
});
test("recovery challenge expires and cannot be replayed after expiry",t=>{
 const f=fixture(t);enroll(f);
 const challenge=f.manager.createChallenge({nowMs:10_000});
 const next=crypto.generateKeyPairSync("ed25519"),nextPublic=next.publicKey.export({type:"spki",format:"pem"}),nextPrivate=next.privateKey.export({type:"pkcs8",format:"pem"});
 const proof=createRecoveryProofEnvelope({challenge,newOwnerPublicKeyPem:nextPublic,issuedAtMs:10_000,expiresAtMs:20_000});
 const signatures=f.recovery.slice(0,2).map(key=>({keyId:require("./owner-authorization").publicKeyInfo(key.publicKeyPem).keyId,signature:signEnvelope(proof,key.privateKeyPem,"OWNER_RECOVERY")}));
 assert.throws(()=>f.manager.recover({challenge,proofEnvelope:proof,recoverySignatures:signatures,newOwnerPublicKeyPem:nextPublic,newOwnerProofSignature:signEnvelope(proof,nextPrivate,"OWNER_RECOVERY"),nowMs:challenge.expiresAtMs+1}),{code:"OWNER_RECOVERY_EXPIRED"});
});
test("recovery fails closed when recovery set is not enrolled",t=>{
 const f=fixture(t);
 assert.throws(()=>f.manager.createChallenge({nowMs:10_000}),{code:"OWNER_RECOVERY_SET_NOT_READY"});
});

test("caps outstanding challenges and expires stale pending rows transactionally",t=>{
 const f=fixture(t);enroll(f);
 f.manager.createChallenge({nowMs:10_000});
 f.manager.createChallenge({nowMs:10_001});
 f.manager.createChallenge({nowMs:10_002});
 assert.throws(()=>f.manager.createChallenge({nowMs:10_003}),{code:"OWNER_RECOVERY_PENDING_LIMIT"});
 const next=f.manager.createChallenge;
 assert.throws(()=>next.call(f.manager,{nowMs:310_003}),{code:"OWNER_RECOVERY_CHALLENGE_RATE_LIMITED"});
 f.manager.createChallenge({nowMs:910_003});
 assert.equal(f.manager.health().pendingChallenges,1);
});
test("challenge rate limit is durable across independent SQLite manager instances",t=>{
 const f=fixture(t);enroll(f);
 f.manager.createChallenge({nowMs:10_000});
 f.manager.createChallenge({nowMs:10_001});
 f.manager.createChallenge({nowMs:10_002});
 const second=createOwnerRecovery({dbPath:f.dbPath,now:()=>310_003});
 try {
  assert.throws(()=>second.createChallenge({nowMs:310_003}),{code:"OWNER_RECOVERY_CHALLENGE_RATE_LIMITED"});
  assert.equal(second.health().pendingChallenges,0);
 } finally { second.close(); }
});
