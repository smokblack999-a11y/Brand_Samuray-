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
