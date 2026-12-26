"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresDppStore } = require("../postgres-store");

test("PostgreSQL store validates injected pool and schema identifier", () => {
  assert.throws(() => createPostgresDppStore(), { code: "DPP_POSTGRES_POOL_INVALID" });
  assert.throws(() => createPostgresDppStore({ pool: { connect() {} }, schema: "bad;drop" }),
    { code: "DPP_POSTGRES_SCHEMA_INVALID" });
});

test("PostgreSQL store requires an actual pool connection contract", () => {
  assert.throws(() => createPostgresDppStore({ pool: {} }), { code: "DPP_POSTGRES_POOL_INVALID" });
});
