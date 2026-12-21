"use strict";
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
function createJobStore(filePath=process.env.COMPUTER_AGENT_JOB_STORE||path.join(__dirname,"..","data","jobs.json")){
 const target=path.resolve(filePath);const jobs=new Map();
 function load(){
  if(!fs.existsSync(target))return;
  let parsed;try{parsed=JSON.parse(fs.readFileSync(target,"utf8"));}catch{throw Object.assign(new Error("JOB_STORE_CORRUPT"),{code:"JOB_STORE_CORRUPT"});}
  if(!parsed||parsed.schema!=="samurai-computer-agent-jobs/v1"||!Array.isArray(parsed.jobs))throw Object.assign(new Error("JOB_STORE_SCHEMA_INVALID"),{code:"JOB_STORE_SCHEMA_INVALID"});
  for(const job of parsed.jobs){if(!job||typeof job.id!=="string"||jobs.has(job.id))throw Object.assign(new Error("JOB_STORE_RECORD_INVALID"),{code:"JOB_STORE_RECORD_INVALID"});jobs.set(job.id,job);}
 }
 function persist(){
  fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
  const data=JSON.stringify({schema:"samurai-computer-agent-jobs/v1",jobs:[...jobs.values()]})+"\n";
  const temp=target+"."+process.pid+"."+crypto.randomUUID()+".tmp";let fd;
  try{fd=fs.openSync(temp,"wx",0o600);fs.writeFileSync(fd,data,"utf8");fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(temp,target);try{const dir=fs.openSync(path.dirname(target),"r");fs.fsyncSync(dir);fs.closeSync(dir);}catch{}}
  catch(error){if(fd!==undefined)try{fs.closeSync(fd);}catch{}try{fs.unlinkSync(temp);}catch{}throw error;}
 }
 load();
 function get(id){const job=jobs.get(id);return job?JSON.parse(JSON.stringify(job)):null;}
 function create(job){if(!job||typeof job.id!=="string"||jobs.has(job.id))throw new Error("JOB_ID_INVALID_OR_DUPLICATE");jobs.set(job.id,JSON.parse(JSON.stringify(job)));try{persist();}catch(error){jobs.delete(job.id);throw error;}return get(job.id);}
 function update(job){if(!job||!jobs.has(job.id))throw new Error("JOB_NOT_FOUND");const old=jobs.get(job.id);jobs.set(job.id,JSON.parse(JSON.stringify(job)));try{persist();}catch(error){jobs.set(job.id,old);throw error;}return get(job.id);}
 function list(limit=200){return [...jobs.values()].slice(-Math.max(1,Math.min(Number(limit)||200,1000))).map(x=>JSON.parse(JSON.stringify(x)));}
 function recoverInterrupted(){const changed=[];for(const job of jobs.values())if(["queued","running","cancelling"].includes(job.status)){job.status="outcome_unknown";job.result={error:"PROCESS_RESTART_OUTCOME_UNKNOWN",automaticRetry:false};job.finishedAt=new Date().toISOString();changed.push(job.id);}if(changed.length)persist();return changed;}
 return {create,update,get,list,recoverInterrupted,health:()=>({ok:true,backend:"atomic-json-file",jobs:jobs.size,singleProcessOnly:true,file:target})};
}
module.exports={createJobStore};