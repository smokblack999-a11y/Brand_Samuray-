"use strict";
const crypto = require("node:crypto");
const test = require("node:test");
const assert = require("node:assert/strict");
const { canonical } = require("../src/evidence-trust-store");
const { createPostgresCheckpointAuthorityStore } = require("../src/postgres-checkpoint-authority-store");
function fakePool() {
  const ledgers = new Map(); let released = 0;
  const execute = async (sql, v = []) => {
    if (sql.includes("SELECT ledger_id, authority_sequence")) {
      const rows = (ledgers.get(v[0]) || []).slice();
      if (sql.includes("ORDER BY authority_sequence DESC")) rows.reverse();
      return { rows };
    }
    if (sql.includes("SELECT authority_sequence, ledger_sequence, checkpoint_hash")) {
      const a = ledgers.get(v[0]) || [], x = a[a.length - 1];
      return { rows: x ? [{ authority_sequence: x.authority_sequence,
        ledger_sequence: x.ledger_sequence, checkpoint_hash: x.checkpoint_hash }] : [] };
    }
    if (sql.startsWith("INSERT INTO")) {
      const [ledger_id, authority_sequence, ledger_sequence, ledger_head_hash,
        previous_checkpoint_hash, checkpoint_hash, json] = v;
      const a = ledgers.get(ledger_id) || [];
      a.push({ ledger_id, authority_sequence, ledger_sequence, ledger_head_hash,
        previous_checkpoint_hash, checkpoint_hash, checkpoint: JSON.parse(json) });
      ledgers.set(ledger_id, a);
    }
    return { rows: [] };
  };
  return { query: execute, async connect() { return { query: execute, release() { released++; } }; },
    inspect: id => (ledgers.get(id) || []).slice(), released: () => released };
}
function record(n, prev, ch) {
  const checkpoint = { schema: "samurai-x10-checkpoint/v1", authorityId: "authority",
    ledgerId: "ledger", authoritySequence: n, previousCheckpointHash: prev,
    ledgerSequence: n * 3, ledgerHeadHash: ch.repeat(64),
    createdAt: "2026-12-26T00:00:00.000Z", keyId: "key", signature: "signature" };
  const checkpointHash = crypto.createHash("sha256").update(canonical(checkpoint)).digest("hex");
  return { checkpoint, checkpointHash };
}
test("PostgreSQL store appends ordered history and reads latest", async () => {
  const pool = fakePool(), store = createPostgresCheckpointAuthorityStore({ pool });
  const a = record(1, "0".repeat(64), "a"), b = record(2, a.checkpointHash, "b");
  assert.deepEqual(await store.appendIfCurrent({ ledgerId: "ledger", expectedAuthoritySequence: 0, record: a }), { ok: true });
  assert.deepEqual(await store.appendIfCurrent({ ledgerId: "ledger", expectedAuthoritySequence: 1, record: b }), { ok: true });
  assert.deepEqual(await store.getLatest("ledger"), b);
  assert.deepEqual(await store.getHistory("ledger"), [a, b]);
  assert.equal(pool.released(), 2);
});
test("PostgreSQL store rejects stale writers and bad chain links", async () => {
  const pool = fakePool(), store = createPostgresCheckpointAuthorityStore({ pool });
  const a = record(1, "0".repeat(64), "a");
  assert.equal((await store.appendIfCurrent({ ledgerId: "ledger", expectedAuthoritySequence: 0, record: a })).ok, true);
  assert.equal((await store.appendIfCurrent({ ledgerId: "ledger", expectedAuthoritySequence: 0,
    record: record(2, a.checkpointHash, "b") })).ok, false);
  assert.equal((await store.appendIfCurrent({ ledgerId: "ledger", expectedAuthoritySequence: 1,
    record: record(2, "f".repeat(64), "c") })).ok, false);
  assert.equal(pool.inspect("ledger").length, 1);
});
test("PostgreSQL store detects checkpoint and column tampering on reads", async () => {
  const pool = fakePool(), store = createPostgresCheckpointAuthorityStore({ pool });
  const a = record(1, "0".repeat(64), "a");
  assert.equal((await store.appendIfCurrent({ ledgerId: "ledger", expectedAuthoritySequence: 0, record: a })).ok, true);
  pool.inspect("ledger")[0].checkpoint.ledgerHeadHash = "b".repeat(64);
  await assert.rejects(() => store.getLatest("ledger"), { code: "CHECKPOINT_AUTHORITY_STORAGE_CORRUPT" });
});
test("PostgreSQL store validates before acquiring a connection", async () => {
  const pool = fakePool(), store = createPostgresCheckpointAuthorityStore({ pool });
  await assert.rejects(() => store.appendIfCurrent({ ledgerId: "", expectedAuthoritySequence: -1 }),
    { code: "CHECKPOINT_AUTHORITY_APPEND_INVALID" });
  assert.equal(pool.released(), 0);
});
