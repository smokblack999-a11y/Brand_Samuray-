"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const { canonical } = require("../src/evidence-trust-store");
const { createPostgresCheckpointAuthorityStore } = require("../src/postgres-checkpoint-authority-store");

test("live PostgreSQL migration, concurrent append, crash recovery, and committed-data reconnect", {
  skip: !process.env.DATABASE_URL || !process.env.POSTGRES_CONTAINER_ID
}, async () => {
  const { Pool } = require("pg");
  const migration = fs.readFileSync(path.join(__dirname, "../migrations/001_checkpoint_authority.sql"), "utf8");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 8 });
  const ledgerId = "ci-" + crypto.randomUUID();
  const tamperLedgerId = "ci-tamper-" + crypto.randomUUID();
  const zeroHash = "0".repeat(64);

  function makeRecord(id, sequence, previousCheckpointHash, ledgerSequence, marker) {
    const checkpoint = {
      schema: "samurai-x10-checkpoint/v1",
      authorityId: "ci-postgres-authority",
      ledgerId: id,
      authoritySequence: sequence,
      previousCheckpointHash,
      ledgerSequence,
      ledgerHeadHash: marker.repeat(64),
      createdAt: new Date().toISOString(),
      keyId: "ci-key",
      signature: "integration-test-signature"
    };
    const checkpointHash = crypto.createHash("sha256")
      .update(canonical(checkpoint)).digest("hex");
    return { checkpoint, checkpointHash };
  }

  try {
    await pool.query(migration);
    await pool.query(migration); // migration must be safely repeatable
    const store = createPostgresCheckpointAuthorityStore({ pool });
    const first = makeRecord(ledgerId, 1, zeroHash, 10, "a");
    assert.deepEqual(await store.appendIfCurrent({
      ledgerId, expectedAuthoritySequence: 0, record: first
    }), { ok: true });

    const candidateA = makeRecord(ledgerId, 2, first.checkpointHash, 20, "b");
    const candidateB = makeRecord(ledgerId, 2, first.checkpointHash, 21, "c");
    const concurrent = await Promise.all([
      store.appendIfCurrent({ ledgerId, expectedAuthoritySequence: 1, record: candidateA }),
      store.appendIfCurrent({ ledgerId, expectedAuthoritySequence: 1, record: candidateB })
    ]);
    assert.equal(concurrent.filter(result => result.ok === true).length, 1,
      "exactly one concurrent writer may append against the same expected sequence");
    assert.equal(concurrent.filter(result => result.ok === false).length, 1,
      "the losing concurrent writer must fail closed");

    const history = await store.getHistory(ledgerId);
    assert.equal(history.length, 2);
    assert.equal(history[0].checkpointHash, first.checkpointHash);
    assert.equal(history[1].checkpoint.previousCheckpointHash, first.checkpointHash);
    assert.equal((await store.getLatest(ledgerId)).checkpoint.authoritySequence, 2);

    const invalidLedgerSequence = makeRecord(
      ledgerId, 3, history[1].checkpointHash, 20, "d"
    );
    assert.deepEqual(await store.appendIfCurrent({
      ledgerId, expectedAuthoritySequence: 2, record: invalidLedgerSequence
    }), { ok: false }, "ledger sequence must be strictly monotonic");

    // Simulate an abrupt PostgreSQL container/process loss, then start the
    // same container. PostgreSQL must perform crash recovery from its data
    // directory/WAL before accepting connections. This is stronger than
    // reconnecting a new client pool to an uninterrupted server.
    await pool.end();
    execFileSync("docker", ["kill", "--signal=KILL", process.env.POSTGRES_CONTAINER_ID], {
      stdio: "pipe", timeout: 30000
    });
    execFileSync("docker", ["start", process.env.POSTGRES_CONTAINER_ID], {
      stdio: "pipe", timeout: 30000
    });
    const reconnectedPool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    try {
      // Wait for PostgreSQL startup and crash recovery to complete.
      let ready = false;
      let lastConnectionError;
      for (let attempt = 0; attempt < 30; attempt += 1) {
        try {
          await reconnectedPool.query("SELECT 1");
          ready = true;
          break;
        } catch (error) {
          lastConnectionError = error;
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
      assert.equal(ready, true, "PostgreSQL must recover and accept connections after abrupt restart: " +
        (lastConnectionError ? lastConnectionError.message : "not ready"));
      const reconnectedStore = createPostgresCheckpointAuthorityStore({ pool: reconnectedPool });
      const latest = await reconnectedStore.getLatest(ledgerId);
      assert.equal(latest.checkpoint.authoritySequence, 2);
      assert.equal((await reconnectedStore.getHistory(ledgerId)).length, 2);

      const tamperRecord = makeRecord(tamperLedgerId, 1, zeroHash, 1, "e");
      assert.deepEqual(await reconnectedStore.appendIfCurrent({
        ledgerId: tamperLedgerId, expectedAuthoritySequence: 0, record: tamperRecord
      }), { ok: true });
      await reconnectedPool.query(
        "UPDATE samurai_checkpoint_authority_records SET checkpoint_hash = $2 WHERE ledger_id = $1",
        [tamperLedgerId, "f".repeat(64)]
      );
      await assert.rejects(
        () => reconnectedStore.getLatest(tamperLedgerId),
        { code: "CHECKPOINT_AUTHORITY_STORAGE_CORRUPT" }
      );
    } finally {
      await reconnectedPool.query(
        "DELETE FROM samurai_checkpoint_authority_records WHERE ledger_id = ANY($1::text[])",
        [[ledgerId, tamperLedgerId]]
      );
      await reconnectedPool.end();
    }
  } finally {
    // pool.end() is safe after it has already been closed above.
    try { await pool.end(); } catch {}
  }
});
