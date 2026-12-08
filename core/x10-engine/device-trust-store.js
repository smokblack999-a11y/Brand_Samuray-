"use strict";
const crypto=require("node:crypto"),fs=require("node:fs"),path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {verifyEnvelopeSignature}=require("./device-signatures");
const {verifyDeviceIdentityProof}=require("./device-identity-signatures");
function fail(code){const e=new Error(code);e.code=code;throw e;}
function validateId(v,code){if(typeof v!=="string"||v.length<1||v.length>128||/[\u0000-\u001f]/.test(v))fail(code);}
function publicKeyInfo({publicKeyPem,publicKeyX509Base64Url}={}){
 let key;
 try{
  if(typeof publicKeyPem==="string"&&publicKeyPem.length>0&&publicKeyPem.length<=8192)key=crypto.createPublicKey(publicKeyPem);
  else if(typeof publicKeyX509Base64Url==="string"&&publicKeyX509Base64Url.length>0&&publicKeyX509Base64Url.length<=16384&&/^[A-Za-z0-9_-]+$/.test(publicKeyX509Base64Url)){
   const der=Buffer.from(publicKeyX509Base64Url,"base64url");
   if(!der.length||der.toString("base64url")!==publicKeyX509Base64Url)fail("DEVICE_PUBLIC_KEY_INVALID");
   key=crypto.createPublicKey({key:der,format:"der",type:"spki"});
  }else fail("DEVICE_PUBLIC_KEY_INVALID");
 }catch(e){if(e?.code==="DEVICE_PUBLIC_KEY_INVALID")throw e;fail("DEVICE_PUBLIC_KEY_INVALID");}
 if(key.type!=="public")fail("DEVICE_PUBLIC_KEY_ALGORITHM_INVALID");
 const algorithm=key.asymmetricKeyType==="ed25519"?"ED25519":key.asymmetricKeyType==="ec"&&key.asymmetricKeyDetails?.namedCurve==="prime256v1"?"ECDSA_P256_SHA256":null;
 if(!algorithm)fail("DEVICE_PUBLIC_KEY_ALGORITHM_INVALID");
 const der=key.export({type:"spki",format:"der"});
 return {pem:key.export({type:"spki",format:"pem"}),x509Base64Url:der.toString("base64url"),keyId:crypto.createHash("sha256").update(der).digest("hex"),algorithm};
}
function createDeviceTrustStore(filePath){
 if(typeof filePath!=="string"||!filePath)fail("DEVICE_STORE_PATH_INVALID");
 const file=path.resolve(filePath);fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
 const db=new DatabaseSync(file);
 db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA journal_mode=DELETE;");
 db.exec("CREATE TABLE IF NOT EXISTS devices(device_id TEXT PRIMARY KEY,key_id TEXT NOT NULL UNIQUE,public_key_pem TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('ACTIVE','REVOKED')),approved_by TEXT NOT NULL,created_at_ms INTEGER NOT NULL,revoked_at_ms INTEGER,last_sequence INTEGER NOT NULL DEFAULT 0 CHECK(last_sequence>=0),key_algorithm TEXT NOT NULL DEFAULT 'ED25519' CHECK(key_algorithm IN ('ED25519','ECDSA_P256_SHA256')));");
 let cols=db.prepare("PRAGMA table_info(devices)").all().map(x=>x.name);
 if(!cols.includes("key_algorithm"))db.exec("ALTER TABLE devices ADD COLUMN key_algorithm TEXT NOT NULL DEFAULT 'ED25519' CHECK(key_algorithm IN ('ED25519','ECDSA_P256_SHA256'))");
 db.exec("CREATE TABLE IF NOT EXISTS consumed_commands(command_id TEXT PRIMARY KEY,device_id TEXT NOT NULL REFERENCES devices(device_id),task_id TEXT NOT NULL,sequence INTEGER NOT NULL CHECK(sequence>0),expires_at_ms INTEGER NOT NULL,consumed_at_ms INTEGER NOT NULL,UNIQUE(device_id,sequence));");
 db.exec("CREATE INDEX IF NOT EXISTS consumed_commands_expiry_idx ON consumed_commands(expires_at_ms);");
 db.exec("CREATE TABLE IF NOT EXISTS pairing_challenge_limits(owner_id TEXT PRIMARY KEY,window_start_ms INTEGER NOT NULL,issued_count INTEGER NOT NULL CHECK(issued_count>=0),last_issued_at_ms INTEGER NOT NULL);");
 db.exec("CREATE TABLE IF NOT EXISTS pairing_challenges(challenge_id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,nonce TEXT NOT NULL,expires_at_ms INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('PENDING','PROOF_VERIFIED','CONSUMED','EXPIRED')),device_id TEXT,public_key_pem TEXT,key_id TEXT,created_at_ms INTEGER NOT NULL,proof_at_ms INTEGER,approved_at_ms INTEGER,key_algorithm TEXT NOT NULL DEFAULT 'ED25519' CHECK(key_algorithm IN ('ED25519','ECDSA_P256_SHA256')));");
 cols=db.prepare("PRAGMA table_info(pairing_challenges)").all().map(x=>x.name);
 if(!cols.includes("key_algorithm"))db.exec("ALTER TABLE pairing_challenges ADD COLUMN key_algorithm TEXT NOT NULL DEFAULT 'ED25519' CHECK(key_algorithm IN ('ED25519','ECDSA_P256_SHA256'))");
 try{fs.chmodSync(file,0o600)}catch{}
 const selectDevice=db.prepare("SELECT device_id,key_id,public_key_pem,status,approved_by,created_at_ms,revoked_at_ms,last_sequence,key_algorithm FROM devices WHERE device_id=?");
 const insertDevice=db.prepare("INSERT INTO devices(device_id,key_id,public_key_pem,status,approved_by,created_at_ms,last_sequence,key_algorithm) VALUES(?,?,?,'ACTIVE',?,?,0,?)");
 const updateRevoke=db.prepare("UPDATE devices SET status='REVOKED',revoked_at_ms=? WHERE device_id=? AND status='ACTIVE'");
 function registerDevice(input){
  if(!input||typeof input!=="object")fail("DEVICE_REGISTRATION_INVALID");
  validateId(input.deviceId,"DEVICE_ID_INVALID");validateId(input.approvedBy,"DEVICE_APPROVER_INVALID");
  const now=Number.isSafeInteger(input.nowMs)?input.nowMs:Date.now(),key=publicKeyInfo(input);
  try{insertDevice.run(input.deviceId,key.keyId,key.pem,input.approvedBy,now,key.algorithm)}catch(e){if(String(e.message).includes("UNIQUE"))fail("DEVICE_ALREADY_REGISTERED");throw e}
  return {deviceId:input.deviceId,keyId:key.keyId,keyAlgorithm:key.algorithm,status:"ACTIVE",approvedBy:input.approvedBy,createdAtMs:now};
 }
 function revokeDevice(id,now=Date.now()){validateId(id,"DEVICE_ID_INVALID");if(!Number.isSafeInteger(now))fail("DEVICE_TIME_INVALID");if(Number(updateRevoke.run(now,id).changes)!==1)fail("DEVICE_NOT_ACTIVE");return {deviceId:id,status:"REVOKED",revokedAtMs:now}}
 function getDevice(id){validateId(id,"DEVICE_ID_INVALID");const row=selectDevice.get(id);return row?{...row}:null}
 function consumeCommand(input){
  if(!input||typeof input!=="object")fail("COMMAND_LEDGER_INPUT_INVALID");
  validateId(input.deviceId,"DEVICE_ID_INVALID");validateId(input.commandId,"COMMAND_ID_INVALID");validateId(input.taskId,"TASK_ID_INVALID");
  if(!Number.isSafeInteger(input.sequence)||input.sequence<1||!Number.isSafeInteger(input.expiresAtMs)||!Number.isSafeInteger(input.nowMs))fail("COMMAND_LEDGER_FIELDS_INVALID");
  if(input.expiresAtMs<=input.nowMs)fail("COMMAND_EXPIRED");
  db.exec("BEGIN IMMEDIATE");try{
   const d=selectDevice.get(input.deviceId);if(!d)fail("DEVICE_NOT_REGISTERED");if(d.status!=="ACTIVE")fail("DEVICE_REVOKED");if(input.sequence<=d.last_sequence)fail("COMMAND_SEQUENCE_REPLAY");
   try{db.prepare("INSERT INTO consumed_commands(command_id,device_id,task_id,sequence,expires_at_ms,consumed_at_ms) VALUES(?,?,?,?,?,?)").run(input.commandId,input.deviceId,input.taskId,input.sequence,input.expiresAtMs,input.nowMs)}catch(e){if(String(e.message).includes("UNIQUE"))fail("COMMAND_REPLAY");throw e}
   const u=db.prepare("UPDATE devices SET last_sequence=? WHERE device_id=? AND status='ACTIVE' AND last_sequence<?").run(input.sequence,input.deviceId,input.sequence);if(Number(u.changes)!==1)fail("COMMAND_SEQUENCE_REPLAY");
   db.exec("COMMIT");return {accepted:true,deviceId:input.deviceId,commandId:input.commandId,sequence:input.sequence};
  }catch(e){try{db.exec("ROLLBACK")}catch{}throw e}
 }
 function createPairingChallenge(input){
  if(!input||typeof input!=="object")fail("PAIRING_INPUT_INVALID");validateId(input.ownerId,"PAIRING_OWNER_INVALID");
  const now=Number.isSafeInteger(input.nowMs)?input.nowMs:Date.now(),ttl=Number.isSafeInteger(input.ttlMs)?input.ttlMs:120000;
  if(ttl<30000||ttl>300000||!Number.isSafeInteger(now+ttl))fail("PAIRING_TTL_INVALID");
  const challengeId=crypto.randomUUID(),nonce=crypto.randomBytes(32).toString("base64url"),expiresAtMs=now+ttl;
  db.exec("BEGIN IMMEDIATE");try{
   db.prepare("UPDATE pairing_challenges SET status='EXPIRED' WHERE status IN ('PENDING','PROOF_VERIFIED') AND expires_at_ms<=?").run(now);
   const rate=db.prepare("SELECT window_start_ms,issued_count,last_issued_at_ms FROM pairing_challenge_limits WHERE owner_id=?").get(input.ownerId);
   if(rate&&now<rate.last_issued_at_ms)fail("PAIRING_CLOCK_ROLLBACK");
   const pending=Number(db.prepare("SELECT COUNT(*) AS count FROM pairing_challenges WHERE owner_id=? AND status IN ('PENDING','PROOF_VERIFIED') AND expires_at_ms>?").get(input.ownerId,now).count);
   if(pending>=3)fail("PAIRING_PENDING_LIMIT");
   if(!rate)db.prepare("INSERT INTO pairing_challenge_limits(owner_id,window_start_ms,issued_count,last_issued_at_ms) VALUES(?,?,1,?)").run(input.ownerId,now,now);
   else if(now-rate.window_start_ms>=900000)db.prepare("UPDATE pairing_challenge_limits SET window_start_ms=?,issued_count=1,last_issued_at_ms=? WHERE owner_id=?").run(now,now,input.ownerId);
   else{
    if(rate.issued_count>=10)fail("PAIRING_RATE_LIMITED");
    db.prepare("UPDATE pairing_challenge_limits SET issued_count=issued_count+1,last_issued_at_ms=? WHERE owner_id=?").run(now,input.ownerId);
   }
   db.prepare("INSERT INTO pairing_challenges(challenge_id,owner_id,nonce,expires_at_ms,status,created_at_ms) VALUES(?,?,?,?,'PENDING',?)").run(challengeId,input.ownerId,nonce,expiresAtMs,now);
   db.exec("COMMIT");return {schema:"samurai-device-pairing/v1",challengeId,nonce,ownerId:input.ownerId,expiresAtMs};
  }catch(e){try{db.exec("ROLLBACK")}catch{}throw e}
 }
 function submitPairingProof(input){
  if(!input||typeof input!=="object")fail("PAIRING_INPUT_INVALID");validateId(input.challengeId,"PAIRING_CHALLENGE_INVALID");validateId(input.deviceId,"DEVICE_ID_INVALID");
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.deviceId))fail("DEVICE_ID_INVALID");
  if(!Number.isSafeInteger(input.nowMs))fail("PAIRING_TIME_INVALID");const key=publicKeyInfo(input);
  db.exec("BEGIN IMMEDIATE");try{
   const c=db.prepare("SELECT * FROM pairing_challenges WHERE challenge_id=?").get(input.challengeId);
   if(!c)fail("PAIRING_CHALLENGE_NOT_FOUND");if(c.status==="EXPIRED")fail("PAIRING_CHALLENGE_EXPIRED");if(c.status!=="PENDING")fail("PAIRING_CHALLENGE_NOT_PENDING");
   if(c.expires_at_ms<=input.nowMs){db.prepare("UPDATE pairing_challenges SET status='EXPIRED' WHERE challenge_id=? AND status='PENDING'").run(input.challengeId);db.exec("COMMIT");fail("PAIRING_CHALLENGE_EXPIRED")}
   let valid=false;
   if(key.algorithm==="ED25519"){
    const e={schema:"samurai-device-pairing/v1",challengeId:c.challenge_id,nonce:c.nonce,ownerId:c.owner_id,expiresAtMs:c.expires_at_ms,deviceId:input.deviceId};
    valid=verifyEnvelopeSignature(e,input.signature,key.pem,"DEVICE_PAIRING");
   }else{
    const e={schema:"samurai-device-identity-proof/v1",deviceId:input.deviceId,challengeId:c.challenge_id,ownerId:c.owner_id,nonce:c.nonce,expiresAtMs:c.expires_at_ms};
    valid=verifyDeviceIdentityProof({envelope:e,signatureBase64Url:input.signature,publicKeyX509Base64Url:key.x509Base64Url,keyId:key.keyId});
   }
   if(!valid)fail("PAIRING_PROOF_INVALID");
   db.prepare("UPDATE pairing_challenges SET status='PROOF_VERIFIED',device_id=?,public_key_pem=?,key_id=?,proof_at_ms=?,key_algorithm=? WHERE challenge_id=? AND status='PENDING'").run(input.deviceId,key.pem,key.keyId,input.nowMs,key.algorithm,input.challengeId);
   db.exec("COMMIT");return {challengeId:input.challengeId,deviceId:input.deviceId,keyId:key.keyId,keyAlgorithm:key.algorithm,status:"PROOF_VERIFIED"};
  }catch(e){try{db.exec("ROLLBACK")}catch{}throw e}
 }
 function approvePairingChallenge(input){
  if(!input||typeof input!=="object")fail("PAIRING_INPUT_INVALID");validateId(input.challengeId,"PAIRING_CHALLENGE_INVALID");validateId(input.ownerId,"PAIRING_OWNER_INVALID");
  if(!Number.isSafeInteger(input.nowMs))fail("PAIRING_TIME_INVALID");
  db.exec("BEGIN IMMEDIATE");try{
   const c=db.prepare("SELECT * FROM pairing_challenges WHERE challenge_id=?").get(input.challengeId);
   if(!c)fail("PAIRING_CHALLENGE_NOT_FOUND");if(c.owner_id!==input.ownerId)fail("PAIRING_OWNER_MISMATCH");if(c.status==="EXPIRED")fail("PAIRING_CHALLENGE_EXPIRED");if(c.status!=="PROOF_VERIFIED")fail("PAIRING_PROOF_REQUIRED");
   if(c.expires_at_ms<=input.nowMs){db.prepare("UPDATE pairing_challenges SET status='EXPIRED' WHERE challenge_id=? AND status='PROOF_VERIFIED'").run(input.challengeId);db.exec("COMMIT");fail("PAIRING_CHALLENGE_EXPIRED")}
   const alg=c.key_algorithm||"ED25519",r=insertDevice.run(c.device_id,c.key_id,c.public_key_pem,input.ownerId,input.nowMs,alg);
   if(Number(r.changes)!==1)fail("DEVICE_REGISTRATION_FAILED");
   db.prepare("UPDATE pairing_challenges SET status='CONSUMED',approved_at_ms=? WHERE challenge_id=? AND status='PROOF_VERIFIED'").run(input.nowMs,input.challengeId);
   db.exec("COMMIT");return {challengeId:input.challengeId,deviceId:c.device_id,keyId:c.key_id,keyAlgorithm:alg,status:"ACTIVE",approvedBy:input.ownerId};
  }catch(e){try{db.exec("ROLLBACK")}catch{}if(String(e.message).includes("UNIQUE"))fail("DEVICE_ALREADY_REGISTERED");throw e}
 }
 function getPairingChallenge(id){validateId(id,"PAIRING_CHALLENGE_INVALID");const r=db.prepare("SELECT challenge_id,owner_id,expires_at_ms,status,device_id,key_id,key_algorithm,created_at_ms,proof_at_ms,approved_at_ms FROM pairing_challenges WHERE challenge_id=?").get(id);return r?{...r}:null}
 function health(){return {ok:true,backend:"sqlite",transactional:true,fileMode:(fs.statSync(file).mode&0o777).toString(8)}}
 return {registerDevice,revokeDevice,getDevice,consumeCommand,createPairingChallenge,submitPairingProof,approvePairingChallenge,getPairingChallenge,health,close:()=>db.close(),file};
}
module.exports={createDeviceTrustStore,publicKeyInfo};
