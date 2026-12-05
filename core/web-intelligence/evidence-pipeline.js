"use strict";
const { normalizeEvidence } = require("./index");
function err(code,message){const e=new Error(message);e.code=code;return e;}
function createEvidencePipeline({registry,store,maxResults=25}={}) {
  if(!registry||typeof registry.run!=="function") throw err("REGISTRY_REQUIRED","Provider registry is required");
  if(!store||typeof store.addMany!=="function"||typeof store.count!=="function") throw err("STORE_REQUIRED","Store must support atomic addMany() and count()");
  const limit=Number.isSafeInteger(maxResults)&&maxResults>0?Math.min(maxResults,100):25;
  function prepare(item,providerId,operation) {
    if(!item||typeof item!=="object"||Array.isArray(item)) throw err("INVALID_PROVIDER_RESULT","Result must be an object");
    return normalizeEvidence({
      title:item.title,
      sourceUrl:item.sourceUrl||item.url,
      selectedText:item.selectedText||item.text||item.content,
      capturedAt:item.capturedAt,
      offer:item.offer,
      provider:{id:providerId,operation}
    });
  }
  async function capture(providerId,operation,input,runOptions={}) {
    const raw=await registry.run(providerId,operation,input,runOptions);
    if(!Array.isArray(raw)) throw err("INVALID_PROVIDER_RESPONSE","Provider must return an array");
    if(raw.length>limit) throw err("RESULT_LIMIT_EXCEEDED","Provider exceeded the result limit");
    const prepared=raw.map(item=>prepare(item,providerId,operation)); // validate entire batch before writes
    const results=store.addMany(prepared);\n    if(!Array.isArray(results)||results.length!==prepared.length) throw err("STORE_BATCH_CONTRACT_VIOLATION","Store addMany() must return one result per input record");
    return {providerId,operation,received:raw.length,stored:results.filter(x=>!x.duplicate).length,duplicates:results.filter(x=>x.duplicate).length,count:store.count(),evidence:results.map(x=>x.record)};
  }
  return Object.freeze({
    search(providerId,query,runOptions) {
      if(typeof query!=="string"||!query.trim()) throw err("INVALID_QUERY","Query must not be empty");
      return capture(providerId,"search",query.trim(),runOptions);
    },
    extract(providerId,urls,runOptions) {
      if(!Array.isArray(urls)||!urls.length||urls.some(x=>typeof x!=="string")) throw err("INVALID_URLS","Expected a non-empty URL array");
      if(urls.length>limit) throw err("RESULT_LIMIT_EXCEEDED","Too many URLs requested");
      return capture(providerId,"extract",[...urls],runOptions);
    }
  });
}
module.exports={createEvidencePipeline};
