"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createSpecStreamProvider,validatePublicTarget,isPublicAddress}=require("./specstream-adapter");

function response(data,status=200) {
  return {ok:status>=200&&status<300,status,body:null,text:async()=>JSON.stringify({data})};
}
const publicLookup=async()=>[{address:"93.184.216.34",family:4}];

test("SpecStream adapter is fail-closed for billing and missing credentials",async()=>{
  const disabled=createSpecStreamProvider({apiKey:"test"});
  await assert.rejects(disabled.search("query"),{code:"BILLING_DISABLED"});
  const noKey=createSpecStreamProvider({allowPaid:true,fetchImpl:async()=>response({sources:[]})});
  await assert.rejects(noKey.search("query"),{code:"SPECSTREAM_API_KEY_MISSING"});
});

test("search uses documented endpoint, bearer auth, fast tier and idempotency",async()=>{
  let captured;
  const provider=createSpecStreamProvider({apiKey:"test-secret",allowPaid:true,fetchImpl:async(url,init)=>{
    captured={url,init};return response({sources:[{url:"https://example.com/a",title:"Example",snippet:"Public snippet"}],rows:[]});
  }});
  const result=await provider.search("industrial bearings",{requestId:"request-123"});
  assert.equal(result.length,1);
  assert.match(captured.url,/api\.specstream\.ai\/v1\/web-search\?/);
  assert.match(captured.url,/speed=fast/);
  assert.equal(captured.init.headers.Authorization,"Bearer test-secret");
  assert.equal(captured.init.headers["Idempotency-Key"],"request-123");
  assert.equal(captured.init.redirect,"error");
});

test("extract validates public targets before making the paid request",async()=>{
  let calls=0;
  const provider=createSpecStreamProvider({apiKey:"test",allowPaid:true,lookup:publicLookup,fetchImpl:async()=>{calls++;return response({results:[{status:"ok",url:"https://example.com/a",title:"A",text:"Readable page"}]});}});
  const result=await provider.extract(["https://example.com/a"]);
  assert.equal(calls,1);assert.equal(result[0].selectedText,"Readable page");
  await assert.rejects(provider.extract(["http://127.0.0.1/admin"]),{code:"IP_LITERAL_NOT_ALLOWED"});
  assert.equal(calls,1);
});

test("extract rejects private, mixed, literal-IP and local targets",async()=>{
  await assert.rejects(validatePublicTarget("https://localhost/a",publicLookup),{code:"UNSAFE_TARGET_HOST"});
  await assert.rejects(validatePublicTarget("https://192.168.1.2/a",publicLookup),{code:"IP_LITERAL_NOT_ALLOWED"});
  await assert.rejects(validatePublicTarget("https://public.example/a",async()=>[
    {address:"93.184.216.34",family:4},{address:"10.0.0.1",family:4}
  ]),{code:"UNSAFE_TARGET_ADDRESS"});
  assert.equal(isPublicAddress("10.0.0.1"),false);
  assert.equal(isPublicAddress("93.184.216.34"),true);
});

test("adapter rejects oversized and malformed API responses",async()=>{
  const large=createSpecStreamProvider({apiKey:"test",allowPaid:true,maxResponseBytes:10,fetchImpl:async()=>response({answer:"this response is too large"})});
  await assert.rejects(large.search("x"),{code:"PROVIDER_RESPONSE_TOO_LARGE"});
  const malformed=createSpecStreamProvider({apiKey:"test",allowPaid:true,fetchImpl:async()=>({ok:true,status:200,body:null,text:async()=>"not-json"})});
  await assert.rejects(malformed.search("x"),{code:"INVALID_PROVIDER_JSON"});
});

test("non-success HTTP responses become typed errors without exposing response body",async()=>{
  const provider=createSpecStreamProvider({apiKey:"test",allowPaid:true,fetchImpl:async()=>response({secret:"do not echo"},402)});
  await assert.rejects(provider.search("x"),{code:"SPECSTREAM_HTTP_402",status:402});
});
