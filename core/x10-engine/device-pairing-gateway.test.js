"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),crypto=require("node:crypto"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),http=require("node:http"),express=require("express");
const {createOwnerAuthorization,createOwnerRequestEnvelope}=require("./owner-authorization");
const {signEnvelope,canonicalize}=require("./device-signatures");
const {ENVELOPE_HEADER,SIGNATURE_HEADER}=require("./owner-auth-middleware");
const {createDeviceTrustStore}=require("./device-trust-store");
const {deviceIdentitySigningBytes}=require("./device-identity-signatures");
const {createDevicePairingRouter}=require("./device-pairing-gateway");
async function fixture(t,{configured=true}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-device-pairing-http-")),owner=crypto.generateKeyPairSync("ed25519");
 const ownerPublicKeyPem=owner.publicKey.export({type:"spki",format:"pem"}),ownerPrivateKeyPem=owner.privateKey.export({type:"pkcs8",format:"pem"});
 const authorization=configured?createOwnerAuthorization({dbPath:path.join(dir,"owner.sqlite"),ownerPublicKeyPem}):null;
 const store=configured?createDeviceTrustStore(path.join(dir,"device.sqlite")):null;
 const app=express();app.use((req,_res,next)=>{req.requestId=crypto.randomUUID();next()});
 app.use(express.json({limit:"64kb",verify(req,_res,b){req.rawBody=Buffer.from(b)}}));
 app.use("/api/x10/devices",createDevicePairingRouter({authorization,deviceTrustStore:store,requireSecureTransport:false,ownerMax:30}));
 const server=http.createServer(app);await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve)});
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));try{store?.close()}catch{}try{authorization?.close()}catch{}fs.rmSync(dir,{recursive:true,force:true})});
 return {url:"http://127.0.0.1:"+server.address().port,authorization,ownerPublicKeyPem,ownerPrivateKeyPem,ownerId:authorization?.health().ownerId||("ed25519:"+require("./owner-authorization").publicKeyInfo(ownerPublicKeyPem).keyId)};
}
function ownerRequest(f,route,body,requestId=crypto.randomUUID()){
 const rawBody=Buffer.from(JSON.stringify(body)),now=Date.now();
 const envelope=createOwnerRequestEnvelope({ownerPublicKeyPem:f.ownerPublicKeyPem,requestId,method:"POST",path:route,bodySha256:crypto.createHash("sha256").update(rawBody).digest("hex"),issuedAtMs:now,expiresAtMs:now+20000});
 return {rawBody,headers:{"content-type":"application/json",[ENVELOPE_HEADER]:Buffer.from(canonicalize(envelope)).toString("base64url"),[SIGNATURE_HEADER]:signEnvelope(envelope,f.ownerPrivateKeyPem,"OWNER_AUTH")}};
}
function send(url,route,request){
 return new Promise((resolve,reject)=>{const u=new URL(url),req=http.request({hostname:u.hostname,port:u.port,path:route,method:"POST",headers:{...request.headers,"content-length":request.rawBody.length}},res=>{const chunks=[];res.on("data",x=>chunks.push(x));res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,body:JSON.parse(Buffer.concat(chunks).toString("utf8"))}))});req.on("error",reject);req.end(request.rawBody)});
}
function p256(){const pair=crypto.generateKeyPairSync("ec",{namedCurve:"prime256v1"}),der=pair.publicKey.export({type:"spki",format:"der"});return {pair,publicKeyX509Base64Url:der.toString("base64url")}}
function proofEnvelope(c,deviceId){return {schema:"samurai-device-identity-proof/v1",deviceId,challengeId:c.challengeId,ownerId:c.ownerId,nonce:c.nonce,expiresAtMs:c.expiresAtMs}}
const DEVICE="33333333-3333-4333-8333-333333333333";

test("HTTP pairing completes owner challenge, Android P-256 proof, owner approval, status and revocation",async t=>{
 const f=await fixture(t),challengePath="/api/x10/devices/pairing/challenge";
 const issued=await send(f.url,challengePath,ownerRequest(f,challengePath,{}));
 assert.equal(issued.status,201,JSON.stringify(issued.body));assert.equal(issued.headers["cache-control"],"no-store");
 const c=issued.body.challenge,k=p256(),envelope=proofEnvelope(c,DEVICE),signature=crypto.sign("sha256",deviceIdentitySigningBytes(envelope),k.pair.privateKey).toString("base64url");
 const proofPath="/api/x10/devices/pairing/proof";
 const proved=await send(f.url,proofPath,{rawBody:Buffer.from(JSON.stringify({challengeId:c.challengeId,deviceId:DEVICE,publicKeyX509Base64Url:k.publicKeyX509Base64Url,signature})),headers:{"content-type":"application/json"}});
 assert.equal(proved.status,200,JSON.stringify(proved.body));assert.equal(proved.body.proof.keyAlgorithm,"ECDSA_P256_SHA256");assert.equal(proved.body.proof.status,"PROOF_VERIFIED");
 const approvePath="/api/x10/devices/pairing/approve";
 const approved=await send(f.url,approvePath,ownerRequest(f,approvePath,{challengeId:c.challengeId}));
 assert.equal(approved.status,200,JSON.stringify(approved.body));assert.equal(approved.body.device.status,"ACTIVE");
 const statusPath="/api/x10/devices/pairing/status";
 const status=await send(f.url,statusPath,ownerRequest(f,statusPath,{challengeId:c.challengeId}));
 assert.equal(status.status,200);assert.equal(status.body.challenge.status,"CONSUMED");
 const revokePath="/api/x10/devices/"+DEVICE+"/revoke";
 const revoked=await send(f.url,revokePath,ownerRequest(f,revokePath,{}));
 assert.equal(revoked.status,200);assert.equal(revoked.body.device.status,"REVOKED");
});

test("pairing HTTP rejects missing owner signatures, invalid device proof and replay",async t=>{
 const f=await fixture(t),challengePath="/api/x10/devices/pairing/challenge";
 const missing=await send(f.url,challengePath,{rawBody:Buffer.from("{}"),headers:{"content-type":"application/json"}});
 assert.equal(missing.status,401);
 const signed=ownerRequest(f,challengePath,{});
 const first=await send(f.url,challengePath,signed);assert.equal(first.status,201);
 const replay=await send(f.url,challengePath,signed);assert.equal(replay.status,409);assert.equal(replay.body.error.code,"OWNER_REQUEST_REPLAY");
 const c=first.body.challenge,deviceId="44444444-4444-4444-8444-444444444444",k=p256();
 const proofPath="/api/x10/devices/pairing/proof";
 const bad=await send(f.url,proofPath,{rawBody:Buffer.from(JSON.stringify({challengeId:c.challengeId,deviceId,publicKeyX509Base64Url:k.publicKeyX509Base64Url,signature:"invalid"})),headers:{"content-type":"application/json"}});
 assert.equal(bad.status,401);assert.equal(bad.body.error.code,"PAIRING_PROOF_INVALID");
});

test("device pairing endpoints fail closed when owner auth or trust store is unavailable",async t=>{
 const f=await fixture(t,{configured:false}),route="/api/x10/devices/pairing/challenge";
 const result=await send(f.url,route,{rawBody:Buffer.from("{}"),headers:{"content-type":"application/json"}});
 assert.equal(result.status,503);assert.equal(result.body.error.code,"DEVICE_PAIRING_NOT_CONFIGURED");
});
