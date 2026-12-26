"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createDppRegistry } = require("../registry");
const { createPostgresDppStore } = require("../postgres-store");

const databaseUrl = process.env.DATABASE_URL;
const skip = !databaseUrl;
const { Pool } = skip ? {} : require("pg");

test("PostgreSQL DPP adapter persists, serializes concurrent writes, and detects privileged tampering", { skip }, async t => {
  const pool = new Pool({ connectionString: databaseUrl, max: 8 });
  let tamperId;
  try {
    const migration = fs.readFileSync(path.join(__dirname, "..", "migrations", "001_dpp_registry.sql"), "utf8");
    const outboxMigration = fs.readFileSync(path.join(__dirname, "..", "migrations", "002_witness_outbox.sql"), "utf8");
    await pool.query(migration);
    await pool.query(migration); // migration must be safely repeatable
    await pool.query(outboxMigration);
    await pool.query(outboxMigration); // outbox migration must also be safely repeatable

    const store = createPostgresDppStore({ pool });
    const registry = createDppRegistry({ store });
    const unique = `ci-${process.pid}-${Date.now()}`;
    const product = {
      category: "vehicle",
      manufacturer: "Example Motors",
      model: "Model A",
      productionYear: 2026,
      identifiers: [{ type: "internal", value: unique }]
    };

    const first = await registry.create({ product, actorId: "ci:test" });
    assert.equal(first.passport.currentVersion, 1);
    assert.equal(first.versions.length, 1);

    const initialOutbox = await store.listWitnessEvents({ passportId: first.passport.passportId });
    assert.equal(initialOutbox.length, 1);
    assert.equal(initialOutbox[0].status, "PENDING");
    assert.equal(initialOutbox[0].contentHash, first.passport.contentHash);
    const outboxDelete = await pool.query(
      "DELETE FROM samurai_dpp.witness_outbox WHERE event_id = $1",
      [initialOutbox[0].eventId]
    ).catch(error => error);
    assert.equal(outboxDelete.code, "P0001");
    assert.match(outboxDelete.message, /DPP_WITNESS_OUTBOX_EVENT_IMMUTABLE/);
    const claimed = await store.claimWitnessEvents({ limit: 10, leaseMs: 5000 });
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0].eventId, initialOutbox[0].eventId);
    assert.equal(await store.finishWitnessEvent({
      eventId: claimed[0].eventId, status: "PENDING", errorCode: "CI_RETRY"
    }), true);
    assert.equal((await store.getWitnessEvent(claimed[0].eventId)).status, "PENDING");

    const contenders = await Promise.allSettled([
      registry.appendVersion({
        passportId: first.passport.passportId, expectedVersion: 1,
        product: { ...product, model: "Model B" }, actorId: "ci:writer-a"
      }),
      registry.appendVersion({
        passportId: first.passport.passportId, expectedVersion: 1,
        product: { ...product, model: "Model C" }, actorId: "ci:writer-b"
      })
    ]);
    assert.equal(contenders.filter(item => item.status === "fulfilled").length, 1);
    assert.equal(contenders.filter(item => item.status === "rejected" && item.reason.code === "DPP_VERSION_CONFLICT").length, 1);

    const current = await registry.get(first.passport.passportId);
    assert.equal(current.passport.currentVersion, 2);
    assert.equal(current.versions[1].previousVersionHash, current.versions[0].contentHash);

    const ordinaryMutation = await pool.query(
      "UPDATE samurai_dpp.passport_versions SET actor_id = 'unauthorized' WHERE passport_id = $1 AND version = 1",
      [first.passport.passportId]
    ).catch(error => error);
    assert.equal(ordinaryMutation.code, "P0001");
    assert.match(ordinaryMutation.message, /DPP_PASSPORT_VERSIONS_APPEND_ONLY/);

    const reconnect = new Pool({ connectionString: databaseUrl, max: 2 });
    try {
      const recovered = await createDppRegistry({ store: createPostgresDppStore({ pool: reconnect }) })
        .get(first.passport.passportId);
      assert.equal(recovered.passport.contentHash, current.passport.contentHash);
      assert.equal(recovered.versions.length, 2);
    } finally {
      await reconnect.end();
    }

    const tamper = await registry.create({
      product: { ...product, identifiers: [{ type: "internal", value: unique + "-tamper" }] },
      actorId: "ci:test"
    });
    tamperId = tamper.passport.passportId;
    await pool.query("ALTER TABLE samurai_dpp.passport_versions DISABLE TRIGGER passport_versions_no_update");
    try {
      await pool.query(
        "UPDATE samurai_dpp.passport_versions SET snapshot = jsonb_set(snapshot, '{product,model}', $1::jsonb) WHERE passport_id = $2 AND version = 1",
        [JSON.stringify("Tampered"), tamperId]
      );
    } finally {
      await pool.query("ALTER TABLE samurai_dpp.passport_versions ENABLE TRIGGER passport_versions_no_update");
    }
    await assert.rejects(() => registry.get(tamperId), { code: "DPP_STORAGE_CORRUPT" });
  } finally {
    await pool.end();
  }
});
