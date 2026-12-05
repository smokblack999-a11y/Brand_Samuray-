"use strict";

const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const { createLocalStore } = require("./store");

const TENANT_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function tenantError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function createTenantStore({ rootDir, tenantId, maxRecords = 200, lockTimeoutMs } = {}) {
  if (typeof rootDir !== "string" || !rootDir.trim()) {
    throw tenantError("TENANT_STORE_ROOT_REQUIRED", "A storage root directory is required");
  }
  if (typeof tenantId !== "string" || !TENANT_ID.test(tenantId)) {
    throw tenantError("INVALID_TENANT_ID", "Tenant ID must be 1-64 safe identifier characters");
  }

  const root = path.resolve(rootDir);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const rootStat = fs.lstatSync(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw tenantError("TENANT_STORE_ROOT_UNSAFE", "Tenant storage root must be a real directory");
  }

  // Never place caller-controlled tenant text in a filesystem path.
  const tenantKey = crypto.createHash("sha256").update(tenantId, "utf8").digest("hex");
  const tenantDir = path.join(root, tenantKey);
  fs.mkdirSync(tenantDir, { recursive: true, mode: 0o700 });
  const tenantStat = fs.lstatSync(tenantDir);
  if (tenantStat.isSymbolicLink() || !tenantStat.isDirectory()) {
    throw tenantError("TENANT_STORE_PATH_UNSAFE", "Tenant storage path must be a real directory");
  }
  try { fs.chmodSync(tenantDir, 0o700); } catch {}

  const store = createLocalStore({
    filePath: path.join(tenantDir, "evidence.json"),
    maxRecords,
    lockTimeoutMs
  });

  return Object.freeze({
    tenantId,
    add: store.add,
    addMany: store.addMany,
    list: store.list,
    getById: store.getById,
    count: store.count,
    integritySnapshot: store.integritySnapshot
  });
}

module.exports = { createTenantStore, TENANT_ID };
