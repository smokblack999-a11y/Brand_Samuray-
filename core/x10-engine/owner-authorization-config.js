"use strict";
const path=require("node:path");
const {createOwnerAuthorization,publicKeyInfo}=require("./owner-authorization");
function fail(code){const error=new Error(code);error.code=code;throw error;}
function loadOwnerAuthConfig(env=process.env){
 if(!env||typeof env!=="object")fail("OWNER_AUTH_ENV_INVALID");
 const pem=String(env.SAMURAI_OWNER_PUBLIC_KEY_PEM||"").replace(/\\n/g,"\n").trim();
 const expected=String(env.SAMURAI_OWNER_KEY_ID||"").trim().toLowerCase();
 const dbPath=String(env.SAMURAI_OWNER_AUTH_DB_PATH||"").trim();
 const present=[pem,expected,dbPath].filter(Boolean).length;
 if(present===0)return null;
 if(present!==3)fail("OWNER_AUTH_CONFIG_INCOMPLETE");
 if(!/^[a-f0-9]{64}$/.test(expected))fail("OWNER_KEY_FINGERPRINT_INVALID");
 if(!path.isAbsolute(dbPath))fail("OWNER_AUTH_DB_PATH_MUST_BE_ABSOLUTE");
 const key=publicKeyInfo(pem);
 if(key.keyId!==expected)fail("OWNER_KEY_FINGERPRINT_MISMATCH");
 return Object.freeze({ownerPublicKeyPem:key.pem,expectedOwnerKeyId:key.keyId,dbPath:path.resolve(dbPath)});
}
function createOwnerAuthorizationFromEnv({env=process.env,now,maxLedgerRows}={}){
 const config=loadOwnerAuthConfig(env);
 if(!config)return {configured:false,authorization:null,health:()=>({ok:false,configured:false})};
 const authorization=createOwnerAuthorization({...config,now,maxLedgerRows});
 return {configured:true,authorization,health:authorization.health};
}
module.exports={loadOwnerAuthConfig,createOwnerAuthorizationFromEnv};
