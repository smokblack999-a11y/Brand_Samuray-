const test=require('node:test');
const assert=require('node:assert/strict');
const {policy}=require('./revenue-rollout-policy');
test('shadow mode never sends',()=>assert.deepEqual(policy({reply:'x',autoReply:true,shadowMode:true,revenueGate:true,allowedByRevenue:true,criticVerdict:'PASS'}),{send:false,status:'SHADOWED',reason:'SHADOW_MODE'}));
test('revenue gate blocks failed critic',()=>assert.equal(policy({reply:'x',autoReply:true,shadowMode:false,revenueGate:true,allowedByRevenue:true,criticVerdict:'FAIL'}).send,false));
test('both gates permit send',()=>assert.deepEqual(policy({reply:'x',autoReply:true,shadowMode:false,revenueGate:true,allowedByRevenue:true,criticVerdict:'PASS'}),{send:true,status:'SENT',reason:'GATES_PASSED'}));

test('DO_NOT_CONTACT is blocked even when the revenue gate is disabled',()=>{
  const result=policy({reply:'x',autoReply:true,shadowMode:false,revenueGate:false,allowedByRevenue:false,criticVerdict:'BYPASS'});
  assert.equal(result.send,false);
  assert.equal(result.status,'BLOCKED');
});
test('an allowlisted response may send when other required switches permit it',()=>{
  assert.equal(policy({reply:'x',autoReply:true,shadowMode:false,revenueGate:false,allowedByRevenue:true,criticVerdict:'BYPASS'}).send,true);
});
