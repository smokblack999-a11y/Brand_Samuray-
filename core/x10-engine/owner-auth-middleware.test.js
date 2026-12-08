"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {createOwnerAuthorization,createOwnerRequestEnvelope}=require("./owner-authorization");
const {signEnvelope,canonicalize}=require("./device-signatures");
const {createOwnerAuthMiddleware,createOwnerAuthProtection,ENVELOPE_HEADER,SIGNATURE_HEADER}=require("./owner-auth-middleware");
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samurai-owner-http-"));
 const pair=crypto.generateKeyPairSync("ed25519");
 const ownerPublicKeyPem=pair.publicKey.export({type:"spki",format:"pem"});
 const privateKeyPem=pair.privateKey.export({type:"pkcs8",format:"pem"});
 const auth=createOwnerAuthorization({dbPath:path.join(dir,"owner.sqlite"),ownerPublicKeyPem});
 t.after(()=>{try{auth.close();}catch{}fs.rmSync(dir,{recursive:true,force:true});});
 return {auth,ownerPublicKeyPem,privateKeyPem};
}
function request(f,overrides={}){
 const method="POST",path="/api/x10/pairing/approve",rawBody=Buffer.from('{"challengeId":"abc"}');
 const bodySha256=crypto.createHash("sha256").update(rawBody).digest("hex");
 const envelope=createOwnerRequestEnvelope({ownerPublicKeyPem:f.ownerPublicKeyPem,method,path,bodySha256,issuedAtMs:Date.now(),expiresAtMs:Date.now()+20_000,...overrides});
 return {secure:true,method,originalUrl:path,rawBody,requestId:"req-1",ip:"127.0.0.1",headers:{[ENVELOPE_HEADER.toLowerCase()]:Buffer.from(canonicalize(envelope)).toString("base64url"),[SIGNATURE_HEADER.toLowerCase()]:signEnvelope(envelope,f.privateKeyPem,"OWNER_AUTH")},get(name){return this.headers[String(name).toLowerCase()];},...overrides};
}
function responseRecorder(){
 return {statusCode:200,headers:{},body:null,setHeader(k,v){this.headers[k]=v;},status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}};
}
function invoke(middleware,req){
 const res=responseRecorder();let nextCalled=false;
 middleware(req,res,()=>{nextCalled=true;});
 return {res,nextCalled,req};
}
test("middleware authorizes signed HTTPS request and exposes derived owner identity",t=>{
 const f=fixture(t),req=request(f),middleware=createOwnerAuthMiddleware({authorization:f.auth});
 const out=invoke(middleware,req);
 assert.equal(out.nextCalled,true);assert.match(out.req.ownerAuth.ownerId,/^ed25519:[a-f0-9]{64}$/);
 assert.equal(out.res.headers["Cache-Control"],"no-store");
});
test("middleware rejects HTTP, query strings, unsupported methods and missing raw body",t=>{
 const f=fixture(t),middleware=createOwnerAuthMiddleware({authorization:f.auth});
 assert.equal(invoke(middleware,{...request(f),secure:false}).res.statusCode,426);
 assert.equal(invoke(middleware,{...request(f),originalUrl:"/api/x10/pairing/approve?x=1"}).res.statusCode,400);
 assert.equal(invoke(middleware,{...request(f),method:"GET"}).res.statusCode,405);
 assert.equal(invoke(middleware,{...request(f),rawBody:null}).res.statusCode,400);
});
test("middleware rejects non-canonical envelope headers and body tampering",t=>{
 const f=fixture(t),middleware=createOwnerAuthMiddleware({authorization:f.auth});
 const valid=request(f);
 const noncanonical={...valid,headers:{...valid.headers,[ENVELOPE_HEADER.toLowerCase()]:Buffer.from(" "+JSON.stringify(JSON.parse(Buffer.from(valid.headers[ENVELOPE_HEADER.toLowerCase()],"base64url").toString()))).toString("base64url")}};
 assert.equal(invoke(middleware,noncanonical).res.statusCode,401);
 const changed={...valid,rawBody:Buffer.from("changed")};
 assert.equal(invoke(middleware,changed).res.statusCode,401);
});
test("middleware consumes request IDs once and returns conflict on replay",t=>{
 const f=fixture(t),middleware=createOwnerAuthMiddleware({authorization:f.auth});
 const req=request(f);
 assert.equal(invoke(middleware,req).nextCalled,true);
 const duplicate=request(f,{envelope:req.envelope});
 duplicate.headers=req.headers;duplicate.rawBody=req.rawBody;
 const out=invoke(middleware,duplicate);
 assert.equal(out.nextCalled,false);assert.equal(out.res.statusCode,409);
});
test("protection stack rate-limits before signature verification",t=>{
 const f=fixture(t),[limiter,auth]=createOwnerAuthProtection({authorization:f.auth,max:1,windowMs:60_000});
 const first=request(f,{envelope:undefined});
 const a=invoke(limiter,first);
 assert.equal(a.nextCalled,true);
 const second=request(f,{envelope:undefined});
 const b=invoke(limiter,second);
 assert.equal(b.nextCalled,false);assert.equal(b.res.statusCode,429);
 assert.equal(typeof auth,"function");
});


test("owner protection bounds distinct client identities before signature work",t=>{
 const f=fixture(t),[limiter,auth]=createOwnerAuthProtection({authorization:f.auth,max:10,maxBuckets:1,windowMs:60_000});
 const first=request(f);first.ip="203.0.113.1";
 assert.equal(invoke(limiter,first).nextCalled,true);
 const second=request(f);second.ip="203.0.113.2";
 const overflow=invoke(limiter,second);
 assert.equal(overflow.nextCalled,false);
 assert.equal(overflow.res.statusCode,503);
 assert.equal(overflow.res.body.error.code,"RATE_LIMIT_CAPACITY");
 assert.equal(typeof auth,"function");
});
