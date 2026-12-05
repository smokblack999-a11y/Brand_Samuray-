"use strict";

const dns = require("node:dns/promises");
const net = require("node:net");

const API_BASE = "https://api.specstream.ai";
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_QUERY_CHARS = 2000;
const MAX_EXTRACT_URLS = 20;

function error(code, message) {
  const value = new Error(message);
  value.code = code;
  return value;
}

const blocked = new net.BlockList();
for (const [subnet, prefix] of [
  ["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],
  ["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],
  ["192.88.99.0",24],["192.168.0.0",16],["198.18.0.0",15],["198.51.100.0",24],
  ["203.0.113.0",24],["224.0.0.0",4],["240.0.0.0",4]
]) blocked.addSubnet(subnet,prefix,"ipv4");
for (const [subnet,prefix] of [
  ["::",128],["::1",128],["fc00::",7],["fe80::",10],["ff00::",8],
  ["2001:db8::",32],["2001::",23],["2002::",16]
]) blocked.addSubnet(subnet,prefix,"ipv6");

function isPublicAddress(address) {
  const family=net.isIP(address);
  if (!family) return false;
  if (family===4) return !blocked.check(address,"ipv4");
  return address.toLowerCase().startsWith("2") || address.toLowerCase().startsWith("3")
    ? !blocked.check(address,"ipv6")
    : false;
}

async function validatePublicTarget(input, lookup = dns.lookup) {
  let url;
  try { url=new URL(input); } catch { throw error("INVALID_TARGET_URL","Extract target must be an absolute HTTP(S) URL"); }
  if (!["http:","https:"].includes(url.protocol) || url.username || url.password || !url.hostname) {
    throw error("UNSAFE_TARGET_URL","Only credential-free HTTP(S) URLs are accepted");
  }
  const hostname=url.hostname.toLowerCase().replace(/^\[|\]$/g,"");
  if (hostname==="localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw error("UNSAFE_TARGET_HOST","Local and internal hostnames are not allowed");
  }
  if (net.isIP(hostname)) throw error("IP_LITERAL_NOT_ALLOWED","Extract targets must use a public DNS hostname, not an IP literal");
  let addresses;
  try { addresses=await lookup(hostname,{all:true,verbatim:true}); }
  catch { throw error("TARGET_DNS_FAILED","Could not resolve extract target hostname"); }
  if (!Array.isArray(addresses) || !addresses.length || addresses.some(item=>!isPublicAddress(item.address))) {
    throw error("UNSAFE_TARGET_ADDRESS","Extract target resolves to a non-public or unsupported address");
  }
  url.hash="";
  return url.toString();
}

async function readBounded(response, maxBytes) {
  if (!response.body || typeof response.body.getReader!=="function") {
    const text=await response.text();
    if (Buffer.byteLength(text,"utf8")>maxBytes) throw error("PROVIDER_RESPONSE_TOO_LARGE","SpecStream response exceeded the size limit");
    return text;
  }
  const reader=response.body.getReader();
  const chunks=[];
  let total=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      total+=value.byteLength;
      if (total>maxBytes) {
        await reader.cancel();
        throw error("PROVIDER_RESPONSE_TOO_LARGE","SpecStream response exceeded the size limit");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  return Buffer.concat(chunks,total).toString("utf8");
}

function createSpecStreamProvider(options={}) {
  const apiKey=String(options.apiKey || process.env.SPECSTREAM_API_KEY || "").trim();
  const allowPaid=options.allowPaid===true;
  const authorize=options.authorize;
  const estimateCostUsd=options.estimateCostUsd;
  const maxCostUsd=Number(options.maxCostUsd);
  const fetchImpl=options.fetchImpl || global.fetch;
  const lookup=options.lookup || dns.lookup;
  const maxResponseBytes=Number.isSafeInteger(options.maxResponseBytes)&&options.maxResponseBytes>0
    ? Math.min(options.maxResponseBytes,MAX_RESPONSE_BYTES) : MAX_RESPONSE_BYTES;

  async function authorizePaidCall(operation, units, context) {
    if (!allowPaid) throw error("BILLING_DISABLED","SpecStream paid calls are disabled; explicit billing opt-in is required");
    if (!apiKey) throw error("SPECSTREAM_API_KEY_MISSING","Set SPECSTREAM_API_KEY on the server");
    if (typeof authorize!=="function" || typeof estimateCostUsd!=="function" ||
        !Number.isFinite(maxCostUsd) || maxCostUsd<=0 || maxCostUsd>100) {
      throw error("BILLING_GATE_NOT_CONFIGURED","Paid calls require an owner authorization callback, a cost estimator, and maxCostUsd between 0 and 100");
    }
    if (context.signal && context.signal.aborted) throw error("REQUEST_ABORTED","SpecStream request was aborted before authorization");
    let estimate;
    try { estimate=await estimateCostUsd({operation,units,requestId:context.requestId||null}); }
    catch { throw error("COST_ESTIMATE_FAILED","Could not estimate SpecStream request cost"); }
    if (context.signal && context.signal.aborted) throw error("REQUEST_ABORTED","SpecStream request was aborted during cost estimation");
    if (!Number.isFinite(estimate) || estimate<0) throw error("INVALID_COST_ESTIMATE","Cost estimate must be a non-negative finite USD amount");
    if (estimate>maxCostUsd) throw error("COST_LIMIT_EXCEEDED","Estimated SpecStream cost exceeds the configured per-call ceiling");
    let approved=false;
    try {
      approved=await authorize({operation,units,estimatedCostUsd:estimate,maxCostUsd,requestId:context.requestId||null});
    } catch {
      throw error("BILLING_AUTHORIZATION_FAILED","Owner authorization callback failed");
    }
    if (context.signal && context.signal.aborted) throw error("REQUEST_ABORTED","SpecStream request was aborted during owner authorization");
    if (approved!==true) throw error("BILLING_NOT_AUTHORIZED","Owner did not approve this paid SpecStream request");
    return estimate;
  }

  async function request(path, init, context) {
    await authorizePaidCall(context.operation,context.units,context);
    if (typeof fetchImpl!=="function") throw error("FETCH_UNAVAILABLE","Node.js fetch is unavailable");
    const response=await fetchImpl(API_BASE+path,{
      ...init,
      redirect:"error",
      signal:context.signal,
      headers:{
        Accept:"application/json",
        Authorization:"Bearer "+apiKey,
        "Idempotency-Key":context.requestId || require("node:crypto").randomUUID(),
        ...(init.headers||{})
      }
    });
    const body=await readBounded(response,maxResponseBytes);
    let parsed;
    try { parsed=JSON.parse(body); } catch { throw error("INVALID_PROVIDER_JSON","SpecStream returned invalid JSON"); }
    if (!response.ok) {
      const failure=error("SPECSTREAM_HTTP_"+response.status,"SpecStream request failed with HTTP "+response.status);
      failure.status=response.status;
      throw failure;
    }
    return parsed && parsed.data ? parsed.data : parsed;
  }

  return Object.freeze({
    id:"specstream",
    capabilities:["search","extract"],
    async search(query,{signal,requestId}={}) {
      if (typeof query!=="string" || !query.trim() || query.trim().length>MAX_QUERY_CHARS) {
        throw error("INVALID_QUERY","Search query must contain 1 to 2,000 characters");
      }
      const params=new URLSearchParams({q:query.trim(),speed:"fast"});
      const data=await request("/v1/web-search?"+params.toString(),{method:"GET"},{signal,requestId,operation:"search",units:1});
      const sources=Array.isArray(data.sources)?data.sources:[];
      const rows=Array.isArray(data.rows)?data.rows:[];
      const candidates=sources.filter(item=>item&&item.url).map(item=>({
        title:item.title || item.site || "SpecStream search result",
        sourceUrl:item.url,
        selectedText:item.snippet || item.title || item.url
      }));
      for (const row of rows) {
        const url=row && (row.page || row.url);
        const text=row && (row.snippet || row.name || (row.fields && JSON.stringify(row.fields)));
        if (url && text) candidates.push({title:row.name || "SpecStream result",sourceUrl:url,selectedText:String(text)});
      }
      const seen=new Set();
      return candidates.filter(item=>{const key=item.sourceUrl+"\n"+item.selectedText;if(seen.has(key))return false;seen.add(key);return true;}).slice(0,10);
    },
    async extract(urls,{signal,requestId}={}) {
      if (!Array.isArray(urls) || !urls.length || urls.length>MAX_EXTRACT_URLS) {
        throw error("INVALID_URLS","Extract accepts between 1 and 20 URLs");
      }
      const safeUrls=[];
      for (const value of urls) safeUrls.push(await validatePublicTarget(value,lookup));
      const data=await request("/v1/extract",{
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({urls:safeUrls,format:"markdown"})
      },{signal,requestId,operation:"extract",units:safeUrls.length});
      if (!Array.isArray(data.results)) throw error("INVALID_PROVIDER_RESPONSE","SpecStream extract response has no results array");
      return data.results.filter(item=>item&&item.status==="ok"&&typeof item.text==="string"&&item.text.trim()).map(item=>({
        title:item.title || item.url || "Extracted page",
        sourceUrl:item.url,
        selectedText:item.text,
        capturedAt:item.published || undefined
      }));
    }
  });
}

module.exports={createSpecStreamProvider,validatePublicTarget,isPublicAddress,API_BASE,MAX_RESPONSE_BYTES};
