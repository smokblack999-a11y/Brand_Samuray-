"use strict";
const {canonicalize}=require("./device-signatures");
const {createRateLimiter}=require("../rate-limit");

const ENVELOPE_HEADER="X-Samurai-Owner-Envelope";
const SIGNATURE_HEADER="X-Samurai-Owner-Signature";
const MAX_ENVELOPE_HEADER_CHARS=8_192;
const MAX_RAW_BODY_BYTES=16*1024*1024;

function response(res,status,code,message,requestId){
 res.setHeader("Cache-Control","no-store");
 return res.status(status).json({ok:false,error:{code,message,requestId:requestId||null}});
}
function decodeEnvelopeHeader(value){
 if(typeof value!=="string"||value.length<1||value.length>MAX_ENVELOPE_HEADER_CHARS||!/^[A-Za-z0-9_-]+$/.test(value)) {
  const error=new Error("OWNER_ENVELOPE_HEADER_INVALID");error.code="OWNER_ENVELOPE_HEADER_INVALID";throw error;
 }
 const bytes=Buffer.from(value,"base64url");
 if(bytes.length===0||bytes.toString("base64url")!==value) {
  const error=new Error("OWNER_ENVELOPE_HEADER_INVALID");error.code="OWNER_ENVELOPE_HEADER_INVALID";throw error;
 }
 const json=bytes.toString("utf8");
 if(!Buffer.from(json,"utf8").equals(bytes)) {
  const error=new Error("OWNER_ENVELOPE_HEADER_INVALID");error.code="OWNER_ENVELOPE_HEADER_INVALID";throw error;
 }
 let envelope;
 try{envelope=JSON.parse(json);}catch{
  const error=new Error("OWNER_ENVELOPE_HEADER_INVALID");error.code="OWNER_ENVELOPE_HEADER_INVALID";throw error;
 }
 if(!envelope||typeof envelope!=="object"||Array.isArray(envelope)||canonicalize(envelope)!==json) {
  const error=new Error("OWNER_ENVELOPE_HEADER_NON_CANONICAL");error.code="OWNER_ENVELOPE_HEADER_NON_CANONICAL";throw error;
 }
 return envelope;
}
function createOwnerAuthMiddleware({authorization,allowedMethods=["POST"],requireSecureTransport=true}={}){
 if(!authorization||typeof authorization.authorize!=="function")throw new Error("OWNER_AUTH_MIDDLEWARE_CONFIG_INVALID");
 if(!Array.isArray(allowedMethods)||allowedMethods.length===0||allowedMethods.some(m=>typeof m!=="string"||!/^[A-Z]{3,10}$/.test(m)))throw new Error("OWNER_AUTH_METHODS_INVALID");
 const allowed=new Set(allowedMethods);
 return function ownerAuthMiddleware(req,res,next){
  if(requireSecureTransport&&req.secure!==true)return response(res,426,"OWNER_HTTPS_REQUIRED","HTTPS is required for owner authorization",req.requestId);
  if(!allowed.has(req.method))return response(res,405,"OWNER_METHOD_NOT_ALLOWED","Method is not enabled for owner authorization",req.requestId);
  const requestPath=req.originalUrl;
  if(typeof requestPath!=="string"||requestPath.length>241||!/^\/[A-Za-z0-9/_-]{1,240}$/.test(requestPath)||requestPath.includes("//")) {
   return response(res,400,"OWNER_PATH_INVALID","Non-canonical request path",req.requestId);
  }
  const get=typeof req.get==="function"?name=>req.get(name):()=>undefined;
  const envelopeHeader=get(ENVELOPE_HEADER);
  const signature=get(SIGNATURE_HEADER);
  if(typeof signature!=="string"||!/^[A-Za-z0-9_-]{86}$/.test(signature))return response(res,401,"OWNER_SIGNATURE_REQUIRED","Owner signature is required",req.requestId);
  try{
   const envelope=decodeEnvelopeHeader(envelopeHeader);
   if(!Buffer.isBuffer(req.rawBody)||req.rawBody.length>MAX_RAW_BODY_BYTES)return response(res,400,"OWNER_RAW_BODY_INVALID","Raw request body is missing or too large",req.requestId);
   const identity=authorization.authorize({envelope,signature,method:req.method,path:requestPath,rawBody:req.rawBody});
   req.ownerAuth=Object.freeze(identity);
   res.setHeader("Cache-Control","no-store");
   return next();
  }catch(error){
   const code=error&&typeof error.code==="string"?error.code:"OWNER_AUTH_INTERNAL_ERROR";
   if(code==="OWNER_REQUEST_REPLAY")return response(res,409,code,"Owner request was already consumed",req.requestId);
   if(code==="OWNER_LEDGER_CAPACITY"||code==="SQLITE_BUSY"||code==="SQLITE_IOERR"||code==="OWNER_AUTH_INTERNAL_ERROR")return response(res,503,code,"Owner authorization is temporarily unavailable",req.requestId);
   return response(res,401,code,"Owner authorization failed",req.requestId);
  }
 };
}
function createOwnerAuthProtection({authorization,windowMs=60_000,max=10,maxBuckets=2_048,keyGenerator}={}){
 const limiter=createRateLimiter({windowMs,max,maxBuckets,keyGenerator:keyGenerator||((req)=>req.ip||req.socket?.remoteAddress||"unknown")});
 const middleware=createOwnerAuthMiddleware({authorization});
 return [limiter,middleware];
}
module.exports={ENVELOPE_HEADER,SIGNATURE_HEADER,MAX_ENVELOPE_HEADER_CHARS,MAX_RAW_BODY_BYTES,decodeEnvelopeHeader,createOwnerAuthMiddleware,createOwnerAuthProtection};
