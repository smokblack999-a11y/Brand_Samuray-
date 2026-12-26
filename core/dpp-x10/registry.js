"use strict";

const crypto = require("node:crypto");
const { canonicalize } = require("./canonical-json");

const SNAPSHOT_SCHEMA = "samurai-dpp-product-snapshot/v1";
const ZERO_HASH = "0".repeat(64);

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function boundedString(value, max, code) {
  if (typeof value !== "string" || !value.trim() || value.length > max || value !== value.trim()) fail(code);
}

function validateProduct(product) {
  if (!isPlainObject(product)) fail("DPP_PRODUCT_INVALID");
  const allowed = new Set(["category", "manufacturer", "model", "productionYear", "identifiers"]);
  if (Object.keys(product).some(key => !allowed.has(key))) fail("DPP_PRODUCT_UNKNOWN_FIELD");
  boundedString(product.category, 80, "DPP_PRODUCT_CATEGORY_INVALID");
  for (const key of ["manufacturer", "model"]) {
    if (Object.hasOwn(product, key)) boundedString(product[key], 160, "DPP_PRODUCT_FIELD_INVALID");
  }
  if (Object.hasOwn(product, "productionYear") &&
      (!Number.isSafeInteger(product.productionYear) || product.productionYear < 1886 || product.productionYear > 2200)) {
    fail("DPP_PRODUCT_YEAR_INVALID");
  }
  if (Object.hasOwn(product, "identifiers")) {
    if (!Array.isArray(product.identifiers) || product.identifiers.length > 20) fail("DPP_IDENTIFIERS_INVALID");
    const seen = new Set();
    for (const item of product.identifiers) {
      if (!isPlainObject(item) || Object.keys(item).length !== 2 ||
          Object.keys(item).some(key => !["type", "value"].includes(key)) ||
          !["manufacturer_serial", "vin", "gtin", "internal"].includes(item.type)) {
        fail("DPP_IDENTIFIER_INVALID");
      }
      boundedString(item.value, 128, "DPP_IDENTIFIER_VALUE_INVALID");
      const key = `${item.type}\u0000${item.value}`;
      if (seen.has(key)) fail("DPP_IDENTIFIER_DUPLICATE");
      seen.add(key);
    }
  }
  return structuredClone(product);
}

function sha256(value) {
  return crypto.createHash("sha256").update(canonicalize(value), "utf8").digest("hex");
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

function validId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && value === value.trim();
}

function createDppRegistry({ store, clock = Date.now, idFactory = crypto.randomUUID } = {}) {
  if (!store || typeof store.createPassport !== "function" ||
      typeof store.getPassport !== "function" || typeof store.appendVersion !== "function") {
    fail("DPP_STORE_CONTRACT_INVALID");
  }
  if (typeof clock !== "function" || typeof idFactory !== "function") fail("DPP_CONFIG_INVALID");

  function timestamp() {
    let value;
    try { value = Number(clock()); } catch { fail("DPP_CLOCK_INVALID"); }
    if (!Number.isFinite(value) || !Number.isFinite(new Date(value).getTime())) fail("DPP_CLOCK_INVALID");
    return new Date(value).toISOString();
  }

  function makeVersion({ passportId, version, previousVersionHash, actorId, product, createdAt }) {
    const snapshot = { schema: SNAPSHOT_SCHEMA, product: validateProduct(product) };
    const payload = { passportId, version, previousVersionHash, actorId, createdAt, snapshot };
    return Object.freeze({ ...payload, contentHash: sha256(payload) });
  }

  function verifyRecord(record) {
    if (!isPlainObject(record) || !isPlainObject(record.passport) || !Array.isArray(record.versions)) {
      fail("DPP_STORAGE_CORRUPT");
    }
    const passport = record.passport;
    const passportKeys = ["schema", "passportId", "createdAt", "currentVersion", "contentHash"];
    if (Object.keys(passport).length !== passportKeys.length ||
        passportKeys.some(key => !Object.hasOwn(passport, key)) ||
        passport.schema !== "samurai-dpp-passport/v1" || !validId(passport.passportId) ||
        !Number.isSafeInteger(passport.currentVersion) || passport.currentVersion < 1 ||
        record.versions.length !== passport.currentVersion) {
      fail("DPP_STORAGE_CORRUPT");
    }
    let previousHash = ZERO_HASH;
    for (let index = 0; index < record.versions.length; index += 1) {
      const version = record.versions[index];
      const versionKeys = ["passportId", "version", "previousVersionHash", "actorId", "createdAt", "snapshot", "contentHash"];
      if (!isPlainObject(version) || Object.keys(version).length !== versionKeys.length ||
          versionKeys.some(key => !Object.hasOwn(version, key)) ||
          version.passportId !== passport.passportId || version.version !== index + 1 ||
          version.previousVersionHash !== previousHash || !validId(version.actorId) ||
          typeof version.createdAt !== "string" || !Number.isFinite(Date.parse(version.createdAt)) ||
          !isPlainObject(version.snapshot) || Object.keys(version.snapshot).length !== 2 ||
          version.snapshot.schema !== SNAPSHOT_SCHEMA || !Object.hasOwn(version.snapshot, "product")) {
        fail("DPP_STORAGE_CORRUPT");
      }
      let product;
      try { product = validateProduct(version.snapshot.product); } catch { fail("DPP_STORAGE_CORRUPT"); }
      const payload = {
        passportId: version.passportId,
        version: version.version,
        previousVersionHash: version.previousVersionHash,
        actorId: version.actorId,
        createdAt: version.createdAt,
        snapshot: { schema: SNAPSHOT_SCHEMA, product }
      };
      if (sha256(payload) !== version.contentHash) fail("DPP_STORAGE_CORRUPT");
      previousHash = version.contentHash;
    }
    const latest = record.versions[record.versions.length - 1];
    if (passport.contentHash !== latest.contentHash || passport.createdAt !== record.versions[0].createdAt ||
        !Number.isFinite(Date.parse(passport.createdAt))) fail("DPP_STORAGE_CORRUPT");
    return true;
  }

  async function get(passportId) {
    if (!validId(passportId)) fail("DPP_PASSPORT_ID_INVALID");
    const record = await store.getPassport(passportId);
    if (!record) return null;
    verifyRecord(record);
    return deepFreeze(structuredClone(record));
  }

  async function create({ product, actorId } = {}) {
    if (!validId(actorId)) fail("DPP_ACTOR_ID_INVALID");
    const passportId = `dpp:product:${idFactory()}`;
    if (!validId(passportId)) fail("DPP_ID_FACTORY_INVALID");
    const createdAt = timestamp();
    const version = makeVersion({
      passportId, version: 1, previousVersionHash: ZERO_HASH,
      actorId, product, createdAt
    });
    const passport = Object.freeze({
      schema: "samurai-dpp-passport/v1",
      passportId,
      createdAt,
      currentVersion: 1,
      contentHash: version.contentHash
    });
    const result = await store.createPassport({ passport, version });
    if (!result || result.ok !== true) fail("DPP_PASSPORT_CREATE_CONFLICT");
    return get(passportId);
  }

  async function appendVersion({ passportId, expectedVersion, product, actorId } = {}) {
    if (!validId(passportId)) fail("DPP_PASSPORT_ID_INVALID");
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) fail("DPP_EXPECTED_VERSION_INVALID");
    if (!validId(actorId)) fail("DPP_ACTOR_ID_INVALID");
    const current = await get(passportId);
    if (!current) fail("DPP_PASSPORT_NOT_FOUND");
    if (current.passport.currentVersion !== expectedVersion) fail("DPP_VERSION_CONFLICT");
    const latest = current.versions[current.versions.length - 1];
    const version = makeVersion({
      passportId,
      version: expectedVersion + 1,
      previousVersionHash: latest.contentHash,
      actorId,
      product,
      createdAt: timestamp()
    });
    const result = await store.appendVersion({ passportId, expectedVersion, version });
    if (!result || result.ok !== true) fail("DPP_VERSION_CONFLICT");
    return get(passportId);
  }

  return Object.freeze({ create, get, appendVersion });
}

module.exports = { SNAPSHOT_SCHEMA, ZERO_HASH, createDppRegistry, validateProduct };
