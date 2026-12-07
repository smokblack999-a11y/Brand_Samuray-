"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createDeviceTrustStore } = require("./device-trust-store");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"samurai-device-trust-"));
  const file = path.join(dir,"trust.sqlite");
  const pair = crypto.generateKeyPairSync("ed25519");
  const publicKeyPem = pair.publicKey.export({ type:"spki", format:"pem" });
  const store = createDeviceTrustStore(file);
  t.after(() => { try { store.close(); } catch {} fs.rmSync(dir,{recursive:true,force:true}); });
  return { store,file,publicKeyPem };
}
function register(store, publicKeyPem, deviceId="device-a") {
  return store.registerDevice({deviceId,publicKeyPem,approvedBy:"owner-session-1",nowMs:1000});
}
function command(overrides={}) {
  return {deviceId:"device-a",commandId:"command-1",taskId:"task-1",sequence:1,expiresAtMs:10000,nowMs:2000,...overrides};
}

test("registers Ed25519 public keys and stores a fingerprint",t=>{
  const {store,publicKeyPem}=fixture(t); const result=register(store,publicKeyPem);
  assert.equal(result.status,"ACTIVE"); assert.match(result.keyId,/^[a-f0-9]{64}$/);
  assert.equal(store.getDevice("device-a").key_id,result.keyId);
});
test("rejects invalid key types and duplicate device registration",t=>{
  const {store,publicKeyPem}=fixture(t); register(store,publicKeyPem);
  assert.throws(()=>register(store,publicKeyPem),{code:"DEVICE_ALREADY_REGISTERED"});
  const rsa=crypto.generateKeyPairSync("rsa",{modulusLength:2048});
  assert.throws(()=>store.registerDevice({deviceId:"device-rsa",publicKeyPem:rsa.publicKey.export({type:"spki",format:"pem"}),approvedBy:"owner"}),{code:"DEVICE_PUBLIC_KEY_ALGORITHM_INVALID"});
});
test("consumes a command once and rejects command-id and sequence replay",t=>{
  const {store,publicKeyPem}=fixture(t); register(store,publicKeyPem);
  assert.equal(store.consumeCommand(command()).accepted,true);
  assert.throws(()=>store.consumeCommand(command()),{code:"COMMAND_SEQUENCE_REPLAY"});
  assert.throws(()=>store.consumeCommand(command({commandId:"command-2",sequence:1})),{code:"COMMAND_SEQUENCE_REPLAY"});
  assert.throws(()=>store.consumeCommand(command({commandId:"command-1",sequence:2})),{code:"COMMAND_REPLAY"});
});
test("rejects expired commands and unknown or revoked devices",t=>{
  const {store,publicKeyPem}=fixture(t);
  assert.throws(()=>store.consumeCommand(command()),{code:"DEVICE_NOT_REGISTERED"});
  register(store,publicKeyPem);
  assert.throws(()=>store.consumeCommand(command({commandId:"expired",expiresAtMs:1999})),{code:"COMMAND_EXPIRED"});
  store.revokeDevice("device-a",3000);
  assert.throws(()=>store.consumeCommand(command({commandId:"after-revoke"})),{code:"DEVICE_REVOKED"});
  assert.equal(store.getDevice("device-a").status,"REVOKED");
});
test("persists device state and sequence across store reopen",t=>{
  const {store,file,publicKeyPem}=fixture(t); register(store,publicKeyPem); store.consumeCommand(command()); store.close();
  const reopened=createDeviceTrustStore(file);
  try { assert.equal(reopened.getDevice("device-a").last_sequence,1); assert.throws(()=>reopened.consumeCommand(command()),{code:"COMMAND_SEQUENCE_REPLAY"}); }
  finally { reopened.close(); }
});
test("health reports SQLite backend and restrictive file mode",t=>{
  const {store}=fixture(t); const health=store.health();
  assert.equal(health.backend,"sqlite"); assert.equal(health.transactional,true); assert.equal(health.fileMode,"600");
});

const { signEnvelope } = require("./device-signatures");

test("pairing requires proof of possession and explicit approval by the same owner", t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-pairing-"));
  const file=path.join(dir,"trust.sqlite");
  const pair=crypto.generateKeyPairSync("ed25519");
  const privateKeyPem=pair.privateKey.export({type:"pkcs8",format:"pem"});
  const publicKeyPem=pair.publicKey.export({type:"spki",format:"pem"});
  const store=createDeviceTrustStore(file);
  t.after(()=>{try{store.close();}catch{}fs.rmSync(dir,{recursive:true,force:true});});
  const challenge=store.createPairingChallenge({ownerId:"owner-session-7",nowMs:1000,ttlMs:60000});
  const signed={schema:challenge.schema,challengeId:challenge.challengeId,nonce:challenge.nonce,ownerId:challenge.ownerId,expiresAtMs:challenge.expiresAtMs,deviceId:"11111111-1111-4111-8111-111111111111"};
  const signature=signEnvelope(signed,privateKeyPem,"DEVICE_PAIRING");
  assert.throws(()=>store.approvePairingChallenge({challengeId:challenge.challengeId,ownerId:"attacker",nowMs:2000}),{code:"PAIRING_OWNER_MISMATCH"});
  assert.throws(()=>store.submitPairingProof({challengeId:challenge.challengeId,deviceId:"11111111-1111-4111-8111-111111111111",publicKeyPem,signature:"invalid",nowMs:2000}),{code:"PAIRING_PROOF_INVALID"});
  assert.throws(()=>store.submitPairingProof({challengeId:challenge.challengeId,deviceId:"33333333-3333-4333-8333-333333333333",publicKeyPem,signature,nowMs:2000}),{code:"PAIRING_PROOF_INVALID"});
  assert.equal(store.submitPairingProof({challengeId:challenge.challengeId,deviceId:"11111111-1111-4111-8111-111111111111",publicKeyPem,signature,nowMs:2000}).status,"PROOF_VERIFIED");
  assert.throws(()=>store.approvePairingChallenge({challengeId:challenge.challengeId,ownerId:"attacker",nowMs:3000}),{code:"PAIRING_OWNER_MISMATCH"});
  const approved=store.approvePairingChallenge({challengeId:challenge.challengeId,ownerId:"owner-session-7",nowMs:3000});
  assert.equal(approved.status,"ACTIVE");
  assert.equal(store.getDevice("11111111-1111-4111-8111-111111111111").status,"ACTIVE");
  assert.equal(store.getPairingChallenge(challenge.challengeId).status,"CONSUMED");
  assert.throws(()=>store.approvePairingChallenge({challengeId:challenge.challengeId,ownerId:"owner-session-7",nowMs:4000}),{code:"PAIRING_PROOF_REQUIRED"});
});

test("pairing challenges expire and cannot be reused", t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-pairing-expiry-"));
  const file=path.join(dir,"trust.sqlite");
  const store=createDeviceTrustStore(file);
  t.after(()=>{try{store.close();}catch{}fs.rmSync(dir,{recursive:true,force:true});});
  const challenge=store.createPairingChallenge({ownerId:"owner-session-1",nowMs:1000,ttlMs:30000});
  const keys=crypto.generateKeyPairSync("ed25519");
  const publicKeyPem=keys.publicKey.export({type:"spki",format:"pem"});
  const signature=signEnvelope({schema:challenge.schema,challengeId:challenge.challengeId,nonce:challenge.nonce,ownerId:challenge.ownerId,expiresAtMs:challenge.expiresAtMs,deviceId:"22222222-2222-4222-8222-222222222222"},keys.privateKey.export({type:"pkcs8",format:"pem"}),"DEVICE_PAIRING");
  assert.throws(()=>store.submitPairingProof({challengeId:challenge.challengeId,deviceId:"22222222-2222-4222-8222-222222222222",publicKeyPem,signature,nowMs:challenge.expiresAtMs}),{code:"PAIRING_CHALLENGE_EXPIRED"});
  assert.throws(()=>store.submitPairingProof({challengeId:challenge.challengeId,deviceId:"22222222-2222-4222-8222-222222222222",publicKeyPem,signature,nowMs:challenge.expiresAtMs+1}),{code:"PAIRING_CHALLENGE_EXPIRED"});
});
