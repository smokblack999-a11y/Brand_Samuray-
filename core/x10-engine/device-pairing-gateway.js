"use strict";
const express=require("express");
const {createOwnerAuthMiddleware}=require("./owner-auth-middleware");
const {createRateLimiter}=require("../rate-limit");
function exactBody(body,fields){
 if(!body||typeof body!=="object"||Array.isArray(body))return false;
 const a=Object.keys(body).sort(),b=[...fields].sort();return a.length===b.length&&a.every((x,i)=>x===b[i]);
}
function error(res,status,code,requestId){
 res.setHeader("Cache-Control","no-store");
 return res.status(status).json({ok:false,error:{code,requestId:requestId||null}});
}
function createDevicePairingRouter({authorization=null,deviceTrustStore=null,requireSecureTransport=true,ownerWindowMs=60000,ownerMax=10,proofWindowMs=900000,proofMax=5,maxBuckets=2048}={}){
 const router=express.Router();
 const unavailable=(_req,res)=>error(res,503,"DEVICE_PAIRING_NOT_CONFIGURED",_req.requestId);
 if(!authorization||!deviceTrustStore){
  router.post("/pairing/challenge",unavailable);
  router.post("/pairing/proof",unavailable);
  router.post("/pairing/approve",unavailable);
  router.post("/pairing/status",unavailable);
  router.post("/:deviceId/revoke",unavailable);
  return router;
 }
 const ownerLimiter=createRateLimiter({windowMs:ownerWindowMs,max:ownerMax,maxBuckets,keyGenerator:req=>req.ip||req.socket?.remoteAddress||"unknown"});
 const proofLimiter=createRateLimiter({windowMs:proofWindowMs,max:proofMax,maxBuckets,keyGenerator:req=>req.ip||req.socket?.remoteAddress||"unknown"});
 const ownerAuth=createOwnerAuthMiddleware({authorization,requireSecureTransport});
 const ownerProtect=[ownerLimiter,ownerAuth];
 router.post("/pairing/challenge",...ownerProtect,(req,res)=>{
  if(!exactBody(req.body,[]))return error(res,400,"PAIRING_CHALLENGE_BODY_INVALID",req.requestId);
  try{
   const challenge=deviceTrustStore.createPairingChallenge({ownerId:req.ownerAuth.ownerId});
   res.setHeader("Cache-Control","no-store");
   return res.status(201).json({ok:true,challenge,requestId:req.requestId});
  }catch(e){const code=typeof e?.code==="string"?e.code:"PAIRING_CHALLENGE_FAILED";const status=["PAIRING_PENDING_LIMIT","PAIRING_RATE_LIMITED"].includes(code)?429:code==="PAIRING_CLOCK_ROLLBACK"?409:400;return error(res,status,code,req.requestId)}
 });
 router.post("/pairing/proof",proofLimiter,(req,res)=>{
  if(!exactBody(req.body,["challengeId","deviceId","publicKeyX509Base64Url","signature"]))return error(res,400,"PAIRING_PROOF_BODY_INVALID",req.requestId);
  try{
   const proof=deviceTrustStore.submitPairingProof({...req.body,nowMs:Date.now()});
   res.setHeader("Cache-Control","no-store");
   return res.status(200).json({ok:true,proof:{challengeId:proof.challengeId,deviceId:proof.deviceId,keyId:proof.keyId,keyAlgorithm:proof.keyAlgorithm,status:proof.status},requestId:req.requestId});
  }catch(e){
   const code=typeof e?.code==="string"?e.code:"PAIRING_PROOF_FAILED";
   const status=code==="PAIRING_PROOF_INVALID"?401:["PAIRING_CHALLENGE_NOT_FOUND","PAIRING_CHALLENGE_NOT_PENDING","PAIRING_CHALLENGE_EXPIRED"].includes(code)?409:400;
   return error(res,status,code,req.requestId);
  }
 });
 router.post("/pairing/approve",...ownerProtect,(req,res)=>{
  if(!exactBody(req.body,["challengeId"]))return error(res,400,"PAIRING_APPROVAL_BODY_INVALID",req.requestId);
  try{
   const result=deviceTrustStore.approvePairingChallenge({challengeId:req.body.challengeId,ownerId:req.ownerAuth.ownerId,nowMs:Date.now()});
   res.setHeader("Cache-Control","no-store");
   return res.status(200).json({ok:true,device:result,requestId:req.requestId});
  }catch(e){
   const code=typeof e?.code==="string"?e.code:"PAIRING_APPROVAL_FAILED";
   const status=["PAIRING_OWNER_MISMATCH","PAIRING_PROOF_REQUIRED","PAIRING_CHALLENGE_EXPIRED","DEVICE_ALREADY_REGISTERED"].includes(code)?409:400;
   return error(res,status,code,req.requestId);
  }
 });
 router.post("/pairing/status",...ownerProtect,(req,res)=>{
  if(!exactBody(req.body,["challengeId"]))return error(res,400,"PAIRING_STATUS_BODY_INVALID",req.requestId);
  try{
   const c=deviceTrustStore.getPairingChallenge(req.body.challengeId);
   if(!c||c.owner_id!==req.ownerAuth.ownerId)return error(res,404,"PAIRING_CHALLENGE_NOT_FOUND",req.requestId);
   res.setHeader("Cache-Control","no-store");
   return res.status(200).json({ok:true,challenge:{challengeId:c.challenge_id,status:c.status,expiresAtMs:c.expires_at_ms,deviceId:c.device_id||null,keyId:c.key_id||null,keyAlgorithm:c.key_algorithm||null},requestId:req.requestId});
  }catch(e){return error(res,400,typeof e?.code==="string"?e.code:"PAIRING_STATUS_FAILED",req.requestId)}
 });
 router.post("/:deviceId/revoke",...ownerProtect,(req,res)=>{
  if(!exactBody(req.body,[]))return error(res,400,"DEVICE_REVOKE_BODY_INVALID",req.requestId);
  try{
   const d=deviceTrustStore.getDevice(req.params.deviceId);
   if(!d||d.approved_by!==req.ownerAuth.ownerId)return error(res,404,"DEVICE_NOT_FOUND",req.requestId);
   const result=deviceTrustStore.revokeDevice(req.params.deviceId,Date.now());
   res.setHeader("Cache-Control","no-store");
   return res.status(200).json({ok:true,device:result,requestId:req.requestId});
  }catch(e){return error(res,400,typeof e?.code==="string"?e.code:"DEVICE_REVOKE_FAILED",req.requestId)}
 });
 return router;
}
module.exports={createDevicePairingRouter};
