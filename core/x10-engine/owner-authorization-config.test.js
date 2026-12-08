"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const os=require("node:os");
const path=require("node:path");
const {loadOwnerAuthConfig,createOwnerAuthorizationFromEnv}=require("./owner-authorization-config");
test("loads a pinned Ed25519 public key and verifies its configured fingerprint",()=>{
 const pair=crypto.generateKeyPairSync("ed25519");
 const pem=pair.publicKey.export({type:"spki",format:"pem"});
 const {publicKeyInfo}=require("./owner-authorization");
 const config=loadOwnerAuthConfig({SAMURAI_OWNER_PUBLIC_KEY_PEM:pem.replace(/\n/g,"\\n"),SAMURAI_OWNER_KEY_ID:publicKeyInfo(pem).keyId,SAMURAI_OWNER_AUTH_DB_PATH:path.join(os.tmpdir(),"samurai-owner-config.sqlite")});
 assert.equal(config.expectedOwnerKeyId,publicKeyInfo(pem).keyId);
 assert.equal(config.ownerPublicKeyPem,publicKeyInfo(pem).pem);
});
test("disables cleanly only when all owner-auth settings are absent",()=>{
 assert.equal(loadOwnerAuthConfig({}),null);
 assert.equal(createOwnerAuthorizationFromEnv({env:{}}).configured,false);
});
test("fails closed on partial, relative, mismatched or private-key bootstrap config",()=>{
 const pair=crypto.generateKeyPairSync("ed25519");
 const privatePem=pair.privateKey.export({type:"pkcs8",format:"pem"});
 const publicPem=pair.publicKey.export({type:"spki",format:"pem"});
 const {publicKeyInfo}=require("./owner-authorization");
 const base={SAMURAI_OWNER_PUBLIC_KEY_PEM:publicPem,SAMURAI_OWNER_KEY_ID:publicKeyInfo(publicPem).keyId,SAMURAI_OWNER_AUTH_DB_PATH:path.join(os.tmpdir(),"samurai-owner-config.sqlite")};
 assert.throws(()=>loadOwnerAuthConfig({SAMURAI_OWNER_PUBLIC_KEY_PEM:publicPem}),{code:"OWNER_AUTH_CONFIG_INCOMPLETE"});
 assert.throws(()=>loadOwnerAuthConfig({...base,SAMURAI_OWNER_AUTH_DB_PATH:"relative.sqlite"}),{code:"OWNER_AUTH_DB_PATH_MUST_BE_ABSOLUTE"});
 assert.throws(()=>loadOwnerAuthConfig({...base,SAMURAI_OWNER_KEY_ID:"0".repeat(64)}),{code:"OWNER_KEY_FINGERPRINT_MISMATCH"});
 assert.throws(()=>loadOwnerAuthConfig({...base,SAMURAI_OWNER_PUBLIC_KEY_PEM:privatePem,SAMURAI_OWNER_KEY_ID:"0".repeat(64)}),{code:"OWNER_PUBLIC_KEY_INVALID"});
});
