"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { canonicalize } = require("../canonical-json");
const { createDppRegistry, ZERO_HASH } = require("../registry");
const { createMemoryDppStore } = require("../memory-store");

function fixture(overrides = {}) {
  let now = Date.parse("2026-12-27T00:00:00.000Z");
  let id = 0;
  const store = overrides.store || createMemoryDppStore();
  const registry = createDppRegistry({
    store,
    clock: () => now,
    idFactory: () => `test-id-${++id}`
  });
  return { registry, store, advance: ms => { now += ms; } };
}

const product = {
  category: "vehicle",
  manufacturer: "Example Motors",
  model: "Model A",
  productionYear: 2026,
  identifiers: [{ type: "internal", value: "ASSET-001" }]
};

test("canonical JSON sorts keys recursively and normalizes negative zero", () => {
  assert.equal(canonicalize({ z: -0, a: { y: 2, x: 1 } }), '{"a":{"x":1,"y":2},"z":0}');
});

test("canonical JSON rejects cycles, non-finite numbers and lone surrogates", () => {
  const cyclic = {}; cyclic.self = cyclic;
  assert.throws(() => canonicalize(cyclic), /DPP_CANONICAL_CYCLE/);
  assert.throws(() => canonicalize({ value: Infinity }), /DPP_CANONICAL_INVALID_NUMBER/);
  assert.throws(() => canonicalize(String.fromCharCode(0xd800)), /DPP_CANONICAL_INVALID_UNICODE/);
  const accessor = Object.defineProperty({}, "x", { enumerable: true, get() { throw new Error("executed"); } });
  assert.throws(() => canonicalize(accessor), /DPP_CANONICAL_ACCESSOR/);
});

test("creates version 1 with deterministic content hash and zero predecessor", async () => {
  const { registry } = fixture();
  const result = await registry.create({ product, actorId: "service:alpha" });
  assert.equal(result.passport.currentVersion, 1);
  assert.equal(result.versions.length, 1);
  assert.equal(result.versions[0].previousVersionHash, ZERO_HASH);
  assert.match(result.passport.contentHash, /^[a-f0-9]{64}$/);
});

test("appends immutable versions with a linked hash chain", async () => {
  const { registry, advance } = fixture();
  const first = await registry.create({ product, actorId: "service:alpha" });
  advance(1000);
  const second = await registry.appendVersion({
    passportId: first.passport.passportId,
    expectedVersion: 1,
    product: { ...product, model: "Model B" },
    actorId: "service:beta"
  });
  assert.equal(second.passport.currentVersion, 2);
  assert.equal(second.versions[1].previousVersionHash, first.versions[0].contentHash);
  assert.notEqual(second.versions[0].contentHash, second.versions[1].contentHash);
  assert.equal(second.versions[0].snapshot.product.model, "Model A");
});

test("rejects stale expected version and returns null for missing passport", async () => {
  const { registry } = fixture();
  const first = await registry.create({ product, actorId: "service:alpha" });
  await assert.rejects(() => registry.appendVersion({
    passportId: first.passport.passportId, expectedVersion: 0, product, actorId: "service:alpha"
  }), { code: "DPP_EXPECTED_VERSION_INVALID" });
  await assert.rejects(() => registry.appendVersion({
    passportId: first.passport.passportId, expectedVersion: 2, product, actorId: "service:alpha"
  }), { code: "DPP_VERSION_CONFLICT" });
  assert.equal(await registry.get("dpp:product:missing"), null);
});

test("detects storage tampering in a stored historical version", async () => {
  const { registry, store } = fixture();
  const first = await registry.create({ product, actorId: "service:alpha" });
  const raw = store.rows.get(first.passport.passportId);
  raw.versions[0].snapshot.product.model = "Tampered";
  store.rows.set(first.passport.passportId, raw);
  await assert.rejects(() => registry.get(first.passport.passportId), { code: "DPP_STORAGE_CORRUPT" });
});

test("detects passport head rollback or mismatch", async () => {
  const { registry, store } = fixture();
  const first = await registry.create({ product, actorId: "service:alpha" });
  const raw = store.rows.get(first.passport.passportId);
  raw.passport.contentHash = "f".repeat(64);
  store.rows.set(first.passport.passportId, raw);
  await assert.rejects(() => registry.get(first.passport.passportId), { code: "DPP_STORAGE_CORRUPT" });
});

test("returned records are deeply frozen defensive copies", async () => {
  const { registry } = fixture();
  const record = await registry.create({ product, actorId: "service:alpha" });
  assert.equal(Object.isFrozen(record), true);
  assert.equal(Object.isFrozen(record.versions[0].snapshot.product), true);
  assert.throws(() => { record.versions[0].snapshot.product.model = "Mutated"; }, TypeError);
});

test("rejects unknown product fields and duplicate identifiers", async () => {
  const { registry } = fixture();
  await assert.rejects(() => registry.create({
    product: { ...product, ownerName: "not-allowed" }, actorId: "service:alpha"
  }), { code: "DPP_PRODUCT_UNKNOWN_FIELD" });
  await assert.rejects(() => registry.create({
    product: { ...product, identifiers: [product.identifiers[0], product.identifiers[0]] },
    actorId: "service:alpha"
  }), { code: "DPP_IDENTIFIER_DUPLICATE" });
});

test("invalid clock fails closed before persistence", async () => {
  const store = createMemoryDppStore();
  const registry = createDppRegistry({ store, clock: () => NaN, idFactory: () => crypto.randomUUID() });
  await assert.rejects(() => registry.create({ product, actorId: "service:alpha" }), { code: "DPP_CLOCK_INVALID" });
  assert.equal(store.rows.size, 0);
});

test("concurrent version writes use compare-and-append and only one wins", async () => {
  const { registry } = fixture();
  const first = await registry.create({ product, actorId: "service:alpha" });
  const writes = await Promise.allSettled([
    registry.appendVersion({
      passportId: first.passport.passportId, expectedVersion: 1,
      product: { ...product, model: "Model B" }, actorId: "service:alpha"
    }),
    registry.appendVersion({
      passportId: first.passport.passportId, expectedVersion: 1,
      product: { ...product, model: "Model C" }, actorId: "service:beta"
    })
  ]);
  assert.equal(writes.filter(item => item.status === "fulfilled").length, 1);
  assert.equal(writes.filter(item => item.status === "rejected").length, 1);
  assert.equal((await registry.get(first.passport.passportId)).passport.currentVersion, 2);
});
