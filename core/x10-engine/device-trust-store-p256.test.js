"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),crypto=require("node:crypto"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {createDeviceTrustStore}=require("./device-trust-store");
const {deviceIdentitySigningBytes}=require("./device-identity-signatures");
const {signEnvelope}=require("./device-signatures");
function setup(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-p256-trust-")),file=path.join(dir,"trust.sqlite"),store=createDeviceTrustStore(file);
 t.after(()=>{try{store.close()}catch{}fs.rmSync(dir,{recursive:true,force:true})});return {dir,file,store};
}
function p256(){
 const pair=crypto.generateKeyPairSync("ec",{namedCurve:"prime256v1"}),der=pair.publicKey.export({type:"spki",format:"der"});
 return {pair,publicKeyX509Base64Url:der.toString("base64url"),keyId:crypto.createHash("sha256").update(der).digest("hex")};
}
function identityEnvelope(c,deviceId){return {schema:"samurai-device-identity-proof/v1",deviceId,challengeId:c.challengeId,ownerId:c.ownerId,nonce:c.nonce,expiresAtMs:c.expiresAtMs}}
function signIdentity(e,privateKey){return crypto.sign("sha256",deviceIdentitySigningBytes(e),privateKey).toString("base64url")}
const DEVICE="11111111-1111-4111-8111-111111111111";

test("pairs Android P-256 identity with challenge proof and explicit owner approval",t=>{
 const {store}=setup(t),k=p256(),c=store.createPairingChallenge({ownerId:"ed25519:owner-key",nowMs:1000,ttlMs:60000}),e=identityEnvelope(c,DEVICE);
 const signature=signIdentity(e,k.pair.privateKey);
 const proof=store.submitPairingProof({challengeId:c.challengeId,deviceId:DEVICE,publicKeyX509Base64Url:k.publicKeyX509Base64Url,signature,nowMs:2000});
 assert.equal(proof.status,"PROOF_VERIFIED");assert.equal(proof.keyAlgorithm,"ECDSA_P256_SHA256");assert.equal(proof.keyId,k.keyId);
 assert.throws(()=>store.approvePairingChallenge({challengeId:c.challengeId,ownerId:"wrong-owner",nowMs:3000}),{code:"PAIRING_OWNER_MISMATCH"});
 const approved=store.approvePairingChallenge({challengeId:c.challengeId,ownerId:"ed25519:owner-key",nowMs:3000});
 assert.equal(approved.status,"ACTIVE");assert.equal(approved.keyAlgorithm,"ECDSA_P256_SHA256");
 const device=store.getDevice(DEVICE);assert.equal(device.status,"ACTIVE");assert.equal(device.key_algorithm,"ECDSA_P256_SHA256");assert.equal(device.key_id,k.keyId);
 assert.equal(store.getPairingChallenge(c.challengeId).status,"CONSUMED");
 assert.throws(()=>store.approvePairingChallenge({challengeId:c.challengeId,ownerId:"ed25519:owner-key",nowMs:4000}),{code:"PAIRING_PROOF_REQUIRED"});
});

test("rejects P-256 proof tampering, wrong keys, and non-P-256 curves",t=>{
 const {store}=setup(t),k=p256(),c=store.createPairingChallenge({ownerId:"owner",nowMs:1000,ttlMs:60000}),e=identityEnvelope(c,DEVICE),sig=signIdentity(e,k.pair.privateKey);
 assert.throws(()=>store.submitPairingProof({challengeId:c.challengeId,deviceId:DEVICE,publicKeyX509Base64Url:k.publicKeyX509Base64Url,signature:sig,nowMs:2000,publicKeyPem:"bad"}),{code:"DEVICE_PUBLIC_KEY_INVALID"});
 assert.throws(()=>store.submitPairingProof({challengeId:c.challengeId,deviceId:DEVICE,publicKeyX509Base64Url:k.publicKeyX509Base64Url,signature:signIdentity({...e,nonce:"tampered"},k.pair.privateKey),nowMs:2000}),{code:"PAIRING_PROOF_INVALID"});
 const other=p256();
 assert.throws(()=>store.submitPairingProof({challengeId:c.challengeId,deviceId:DEVICE,publicKeyX509Base64Url:other.publicKeyX509Base64Url,signature:sig,nowMs:2000}),{code:"PAIRING_PROOF_INVALID"});
 const p384=crypto.generateKeyPairSync("ec",{namedCurve:"secp384r1"}),der=p384.publicKey.export({type:"spki",format:"der"});
 assert.throws(()=>store.submitPairingProof({challengeId:c.challengeId,deviceId:DEVICE,publicKeyX509Base64Url:der.toString("base64url"),signature:sig,nowMs:2000}),{code:"DEVICE_PUBLIC_KEY_ALGORITHM_INVALID"});
});

test("retains Ed25519 pairing compatibility",t=>{
 const {store}=setup(t),pair=crypto.generateKeyPairSync("ed25519"),pem=pair.publicKey.export({type:"spki",format:"pem"}),priv=pair.privateKey.export({type:"pkcs8",format:"pem"});
 const c=store.createPairingChallenge({ownerId:"owner",nowMs:1000,ttlMs:60000}),deviceId="22222222-2222-4222-8222-222222222222";
 const e={schema:c.schema,challengeId:c.challengeId,nonce:c.nonce,ownerId:c.ownerId,expiresAtMs:c.expiresAtMs,deviceId};
 const signature=signEnvelope(e,priv,"DEVICE_PAIRING");
 store.submitPairingProof({challengeId:c.challengeId,deviceId,publicKeyPem:pem,signature,nowMs:2000});
 const approved=store.approvePairingChallenge({challengeId:c.challengeId,ownerId:"owner",nowMs:3000});
 assert.equal(approved.keyAlgorithm,"ED25519");assert.equal(store.getDevice(deviceId).key_algorithm,"ED25519");
});

test("expired challenge state is durably committed and cannot be replayed",t=>{
 const {store}=setup(t),c=store.createPairingChallenge({ownerId:"owner",nowMs:1000,ttlMs:30000}),k=p256(),deviceId=DEVICE;
 const e=identityEnvelope(c,deviceId),signature=signIdentity(e,k.pair.privateKey);
 assert.throws(()=>store.submitPairingProof({challengeId:c.challengeId,deviceId,publicKeyX509Base64Url:k.publicKeyX509Base64Url,signature,nowMs:c.expiresAtMs}),{code:"PAIRING_CHALLENGE_EXPIRED"});
 assert.equal(store.getPairingChallenge(c.challengeId).status,"EXPIRED");
 assert.throws(()=>store.submitPairingProof({challengeId:c.challengeId,deviceId,publicKeyX509Base64Url:k.publicKeyX509Base64Url,signature,nowMs:c.expiresAtMs+1}),{code:"PAIRING_CHALLENGE_NOT_PENDING"});
});

test("migrates existing trust database rows as Ed25519 without changing their identity",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-p256-migration-")),file=path.join(dir,"trust.sqlite");
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const old=new DatabaseSync(file);
 old.exec("CREATE TABLE devices(device_id TEXT PRIMARY KEY,key_id TEXT NOT NULL UNIQUE,public_key_pem TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('ACTIVE','REVOKED')),approved_by TEXT NOT NULL,created_at_ms INTEGER NOT NULL,revoked_at_ms INTEGER,last_sequence INTEGER NOT NULL DEFAULT 0 CHECK(last_sequence>=0));");
 old.exec("CREATE TABLE pairing_challenges(challenge_id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,nonce TEXT NOT NULL,expires_at_ms INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('PENDING','PROOF_VERIFIED','CONSUMED','EXPIRED')),device_id TEXT,public_key_pem TEXT,key_id TEXT,created_at_ms INTEGER NOT NULL,proof_at_ms INTEGER,approved_at_ms INTEGER);");
 const pair=crypto.generateKeyPairSync("ed25519"),pem=pair.publicKey.export({type:"spki",format:"pem"}),der=pair.publicKey.export({type:"spki",format:"der"}),kid=crypto.createHash("sha256").update(der).digest("hex");
 old.prepare("INSERT INTO devices(device_id,key_id,public_key_pem,status,approved_by,created_at_ms,last_sequence) VALUES(?,?,?,'ACTIVE','owner',1,0)").run("legacy",kid,pem);old.close();
 const migrated=createDeviceTrustStore(file);
 try{assert.equal(migrated.getDevice("legacy").key_algorithm,"ED25519");assert.equal(migrated.getDevice("legacy").key_id,kid)}finally{migrated.close()}
});


test("approval after verified proof expiry is durably rejected and remains expired",t=>{
 const {store}=setup(t),k=p256(),c=store.createPairingChallenge({ownerId:"owner",nowMs:1000,ttlMs:30000}),e=identityEnvelope(c,DEVICE),signature=signIdentity(e,k.pair.privateKey);
 store.submitPairingProof({challengeId:c.challengeId,deviceId:DEVICE,publicKeyX509Base64Url:k.publicKeyX509Base64Url,signature,nowMs:2000});
 assert.throws(()=>store.approvePairingChallenge({challengeId:c.challengeId,ownerId:"owner",nowMs:c.expiresAtMs}),{code:"PAIRING_CHALLENGE_EXPIRED"});
 assert.equal(store.getPairingChallenge(c.challengeId).status,"EXPIRED");
 assert.throws(()=>store.approvePairingChallenge({challengeId:c.challengeId,ownerId:"owner",nowMs:c.expiresAtMs+1}),{code:"PAIRING_CHALLENGE_EXPIRED"});
 assert.equal(store.getDevice(DEVICE),null);
});
