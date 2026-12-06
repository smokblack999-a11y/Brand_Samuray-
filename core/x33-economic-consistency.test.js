"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {asMicro,allocateSettlement,canonical,fingerprint,ledgerHash,verifyLedgerSequence,STATUS,OP,TRANSITIONS} = require("./x33-economic-consistency");

test("micro-KZT uses integer BIGINT semantics",()=>{
  assert.equal(asMicro("1500000"),1500000n);
  assert.throws(()=>asMicro(1.5),/integer/);
  assert.throws(()=>asMicro("1.2"),/integer/);
  assert.throws(()=>asMicro("9223372036854775808"),/BIGINT/);
});

test("normal settlement releases reservation and spends actual",()=>{
  const r=allocateSettlement({limit:10000000,spent:2000000,committed:3000000,reserved:3000000,actual:2500000,wasExpired:false});
  assert.equal(r.authorizedSpend,2500000n);
  assert.equal(r.unbudgetedDelta,0n);
  assert.equal(r.newSpent,4500000n);
  assert.equal(r.newCommitted,0n);
  assert.equal(r.status,STATUS.SETTLED);
});

test("overflow preserves exact provider cost instead of writing actual zero",()=>{
  const r=allocateSettlement({limit:10000000,spent:8500000,committed:1000000,reserved:1000000,actual:3000000,wasExpired:false});
  assert.equal(r.authorizedSpend,1500000n);
  assert.equal(r.unbudgetedDelta,1500000n);
  assert.equal(r.newSpent,10000000n);
  assert.equal(r.newCommitted,0n);
  assert.equal(r.status,STATUS.OVERFLOW_REJECTED);
  assert.equal(r.operation,OP.SETTLE_OVERAGE);
});

test("late settlement after expiry becomes explicit unbudgeted actual",()=>{
  const r=allocateSettlement({limit:10000000,spent:2000000,committed:0,reserved:1000000,actual:500000,wasExpired:true});
  assert.equal(r.authorizedSpend,0n);
  assert.equal(r.unbudgetedDelta,500000n);
  assert.equal(r.status,STATUS.SETTLED_AFTER_EXPIRY);
  assert.equal(r.operation,OP.SETTLE_AFTER_EXPIRY);
});

test("active reservation whose database expiry has passed is settled as unbudgeted late actual",()=>{
  const r=allocateSettlement({limit:10000000,spent:2000000,committed:1000000,reserved:1000000,actual:900000,wasExpired:false,expiredByTime:true});
  assert.equal(r.authorizedSpend,0n);
  assert.equal(r.unbudgetedDelta,900000n);
  assert.equal(r.newSpent,2000000n);
  assert.equal(r.newCommitted,0n);
  assert.equal(r.status,STATUS.SETTLED_AFTER_EXPIRY);
  assert.equal(r.operation,OP.SETTLE_AFTER_EXPIRY);
});

test("hash/fingerprint are deterministic",()=>{
  assert.equal(canonical({b:2,a:1}),canonical({a:1,b:2}));
  assert.equal(fingerprint({tenantId:"t",eventId:"e",estimateMicro:"10",ttlMs:1000}),fingerprint({ttlMs:1000,estimateMicro:"10",eventId:"e",tenantId:"t"}));
  const packet={tenantId:"t",reservationId:"r",eventId:"e",operation:"RESERVE",operationKey:"k",deltaSpentMicro:"0",deltaCommittedMicro:"10",deltaUnbudgetedMicro:"0",previousSpentMicro:"0",newSpentMicro:"0",previousCommittedMicro:"0",newCommittedMicro:"10",previousUnbudgetedMicro:"0",newUnbudgetedMicro:"0",createdAt:"2026-10-04T00:00:00.000Z"};
  assert.equal(ledgerHash(packet,null),ledgerHash({...packet},null));
});

test("ARMED is not a spending state",()=>{
  assert.deepEqual([...TRANSITIONS.ARMED],["ACTIVE"]);
  assert.equal(TRANSITIONS.ARMED.has("TRIPPED"),false);
});

test("settlement refuses signed BIGINT overflow",()=>{
  assert.throws(
    ()=>allocateSettlement({
      limit:"9223372036854775807",
      spent:"9223372036854775807",
      committed:"0",
      reserved:"1",
      actual:"1",
      wasExpired:false
    }),
    /BIGINT overflow/
  );
});

test("autonomy transitions are a strict one-way recovery path",()=>{
  assert.equal(TRANSITIONS.ACTIVE.has("MANUAL_REVIEW"),false);
  assert.equal(TRANSITIONS.TRIPPED.has("ACTIVE"),false);
  assert.equal(TRANSITIONS.MANUAL_REVIEW.has("ARMED"),true);
  assert.equal(TRANSITIONS.ARMED.has("ACTIVE"),true);
});

test("overflow is bounded: authorized spend never exceeds remaining budget",()=>{
  const r=allocateSettlement({
    limit:"1000000",
    spent:"999999",
    committed:"1",
    reserved:"1",
    actual:"999999999999",
    wasExpired:false
  });
  // The reservation is released before settlement, leaving exactly one micro-KZT available.
  // Partial authorization is capped at that remaining amount; the excess stays unbudgeted.
  assert.equal(r.authorizedSpend,1n);
  assert.equal(r.unbudgetedDelta,999999999998n);
  assert.equal(r.newSpent,1000000n);
  assert.equal(r.newCommitted,0n);
});


test("idempotency fingerprint changes when economic reservation terms change",()=>{
  const base={tenantId:"t1",eventId:"e1",estimateMicro:"1000000",ttlMs:60000};
  assert.notEqual(fingerprint(base),fingerprint({...base,estimateMicro:"1000001"}));
  assert.notEqual(fingerprint(base),fingerprint({...base,ttlMs:60001}));
});

test("settlement overage within remaining budget remains authorized",()=>{
  const r=allocateSettlement({
    limit:"10000000",
    spent:"2000000",
    committed:"3000000",
    reserved:"1000000",
    actual:"4000000",
    wasExpired:false
  });
  assert.equal(r.authorizedSpend,4000000n);
  assert.equal(r.unbudgetedDelta,0n);
  assert.equal(r.newSpent,6000000n);
  assert.equal(r.newCommitted,2000000n);
  assert.equal(r.status,STATUS.SETTLED_WITH_OVERAGE);
});

test("expired reservation never silently consumes budget",()=>{
  const r=allocateSettlement({
    limit:"10000000",
    spent:"9000000",
    committed:"0",
    reserved:"1000000",
    actual:"500000",
    wasExpired:true
  });
  assert.equal(r.authorizedSpend,0n);
  assert.equal(r.unbudgetedDelta,500000n);
  assert.equal(r.newSpent,9000000n);
  assert.equal(r.newCommitted,0n);
});

test("ledger audit rejects internally inconsistent deltas even with a valid hash",()=>{
  const createdAt="2026-12-06T00:00:00.000Z";
  const row={
    tenant_id:"t",reservation_id:"r",event_id:"e",operation:"RESERVE",operation_key:"reserve:1",
    delta_spent_micro:"0",delta_committed_micro:"10",delta_unbudgeted_micro:"0",
    previous_spent_micro:"0",new_spent_micro:"0",
    previous_committed_micro:"0",new_committed_micro:"11",
    previous_unbudgeted_micro:"0",new_unbudgeted_micro:"0",
    previous_hash:null,created_at:createdAt
  };
  const packet={tenantId:"t",reservationId:"r",eventId:"e",operation:"RESERVE",operationKey:"reserve:1",deltaSpentMicro:"0",deltaCommittedMicro:"10",deltaUnbudgetedMicro:"0",previousSpentMicro:"0",newSpentMicro:"0",previousCommittedMicro:"0",newCommittedMicro:"11",previousUnbudgetedMicro:"0",newUnbudgetedMicro:"0",createdAt};
  row.record_hash=ledgerHash(packet,null);
  assert.equal(verifyLedgerSequence([row]).failure,"LEDGER_DELTA_MISMATCH");
});

test("ledger audit rejects a broken previous-state link",()=>{
  const createdAt="2026-12-06T00:00:00.000Z";
  const first={tenant_id:"t",reservation_id:"r1",event_id:"e1",operation:"RESERVE",operation_key:"k1",delta_spent_micro:"0",delta_committed_micro:"10",delta_unbudgeted_micro:"0",previous_spent_micro:"0",new_spent_micro:"0",previous_committed_micro:"0",new_committed_micro:"10",previous_unbudgeted_micro:"0",new_unbudgeted_micro:"0",previous_hash:null,created_at:createdAt};
  const p1={tenantId:"t",reservationId:"r1",eventId:"e1",operation:"RESERVE",operationKey:"k1",deltaSpentMicro:"0",deltaCommittedMicro:"10",deltaUnbudgetedMicro:"0",previousSpentMicro:"0",newSpentMicro:"0",previousCommittedMicro:"0",newCommittedMicro:"10",previousUnbudgetedMicro:"0",newUnbudgetedMicro:"0",createdAt};
  first.record_hash=ledgerHash(p1,null);
  const second={...first,reservation_id:"r2",event_id:"e2",operation_key:"k2",delta_committed_micro:"5",previous_committed_micro:"0",new_committed_micro:"5",previous_hash:first.record_hash};
  const p2={tenantId:"t",reservationId:"r2",eventId:"e2",operation:"RESERVE",operationKey:"k2",deltaSpentMicro:"0",deltaCommittedMicro:"5",deltaUnbudgetedMicro:"0",previousSpentMicro:"0",newSpentMicro:"0",previousCommittedMicro:"0",newCommittedMicro:"5",previousUnbudgetedMicro:"0",newUnbudgetedMicro:"0",createdAt};
  second.record_hash=ledgerHash(p2,first.record_hash);
  assert.equal(verifyLedgerSequence([first,second]).failure,"LEDGER_PREVIOUS_STATE_MISMATCH");
});
