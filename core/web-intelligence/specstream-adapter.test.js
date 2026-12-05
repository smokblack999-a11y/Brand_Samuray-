"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createSpecStreamProvider,validatePublicTarget,isPublicAddress}=require("./specstream-adapter");

function response(data,status=200) {
  return {ok:status>=200&&status<300,status,body:null,text:async()=>JSON.stringify({data})};
}
const publicLookup=async()=>[{address:"93.184.216.34",family:4}];
const paidOptions=(extra={})=>({
  apiKey:"test-secret",
  allowPaid:true,
  estimateCostUsd:async()=>0.001,
  authorize:async()=>true,
  maxCostUsd:0.01,
  ...extra
});

test("SpecStream adapter is fail-closed unless paid access and a complete billing gate are configured",async()=>{
  const disabled=createSpecStreamProvider({apiKey:"test"});
  await assert.rejects(disabled.search("query"),{code:"BILLING_DISABLED"});
  const incomplete=createSpecStreamProvider({apiKey:"test",allowPaid:true,fetchImpl:async()=>response({sources:[]})});
  await assert.rejects(incomplete.search("query"),{code:"BILLING_GATE_NOT_CONFIGURED"});
  const noKey=createSpecStreamProvider(paidOptions({apiKey:""}));
  await assert.rejects(noKey.search("query"),{code:"SPECSTREAM_API_KEY_MISSING"});
});

test("search uses documented endpoint, bearer auth, fast tier and idempotency after owner approval",async()=>{
  let captured,approval;
  const provider=createSpecStreamProvider(paidOptions({
    authorize:async(input)=>{approval=input;return true;},
    fetchImpl:async(url,init)=>{captured={url,init};return response({sources:[{url:"https://example.com/a",title:"Example",snippet:"Public snippet"}],rows:[]});}
  }));
  const result=await provider.search("industrial bearings",{requestId:"request-123"});
  assert.equal(result.length,1);
  assert.match(captured.url,/api\.specstream\.ai\/v1\/web-search\?/);
  assert.match(captured.url,/speed=fast/);
  assert.equal(captured.init.headers.Authorization,"Bearer test-secret");
  assert.equal(captured.init.headers["Idempotency-Key"],"request-123");
  assert.equal(captured.init.redirect,"error");
  assert.deepEqual(approval,{operation:"search",units:1,estimatedCostUsd:0.001,maxCostUsd:0.01,requestId:"request-123"});
});

test("owner denial blocks the paid request before fetch",async()=>{
  let calls=0;
  const provider=createSpecStreamProvider(paidOptions({
    authorize:async()=>false,
    fetchImpl:async()=>{calls++;return response({sources:[]});}
  }));
  await assert.rejects(provider.search("industrial bearings"),{code:"BILLING_NOT_AUTHORIZED"});
  assert.equal(calls,0);
});

test("cost ceiling blocks the paid request before owner approval and fetch",async()=>{
  let approvals=0,calls=0;
  const provider=createSpecStreamProvider(paidOptions({
    estimateCostUsd:async()=>0.02,
    authorize:async()=>{approvals++;return true;},
    fetchImpl:async()=>{calls++;return response({sources:[]});}
  }));
  await assert.rejects(provider.search("industrial bearings"),{code:"COST_LIMIT_EXCEEDED"});
  assert.equal(approvals,0);
  assert.equal(calls,0);
});


test("abort during owner authorization prevents the paid network request",async()=>{
  const controller=new AbortController();
  let calls=0;
  const provider=createSpecStreamProvider(paidOptions({
    authorize:async()=>{controller.abort();return true;},
    fetchImpl:async()=>{calls++;return response({sources:[]});}
  }));
  await assert.rejects(provider.search("industrial bearings",{signal:controller.signal}),{code:"REQUEST_ABORTED"});
  assert.equal(calls,0);
});

test("extract validates public targets before owner approval and paid request; estimate is per URL",async()=>{
  let calls=0,approval;
  const provider=createSpecStreamProvider(paidOptions({
    lookup:publicLookup,
    estimateCostUsd:async({operation,units})=>operation==="extract"?units*0.0008:0.001,
    authorize:async(input)=>{approval=input;return true;},
    fetchImpl:async()=>{calls++;return response({results:[{status:"ok",url:"https://example.com/a",title:"A",text:"Readable page"}]});}
  }));
  const result=await provider.extract(["https://example.com/a"]);
  assert.equal(calls,1);
  assert.equal(result[0].selectedText,"Readable page");
  assert.equal(approval.operation,"extract");
  assert.equal(approval.units,1);
  assert.equal(approval.estimatedCostUsd,0.0008);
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
  const large=createSpecStreamProvider(paidOptions({maxResponseBytes:10,fetchImpl:async()=>response({answer:"this response is too large"})}));
  await assert.rejects(large.search("x"),{code:"PROVIDER_RESPONSE_TOO_LARGE"});
  const malformed=createSpecStreamProvider(paidOptions({fetchImpl:async()=>({ok:true,status:200,body:null,text:async()=>"not-json"})}));
  await assert.rejects(malformed.search("x"),{code:"INVALID_PROVIDER_JSON"});
});

test("non-success HTTP responses become typed errors without exposing response body",async()=>{
  const provider=createSpecStreamProvider(paidOptions({fetchImpl:async()=>response({secret:"do not echo"},402)}));
  await assert.rejects(provider.search("x"),{code:"SPECSTREAM_HTTP_402",status:402});
});
