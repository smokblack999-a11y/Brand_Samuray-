"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { normalizeDomain } = require("./domain-normalizer");
const { findProvider } = require("./provider-registry");

function storeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function createMailStore(options = {}) {
  if (!options.filePath || typeof options.filePath !== "string") {
    throw storeError("STORE_PATH_REQUIRED", "An explicit SQLite filePath is required");
  }
  const filePath = path.resolve(options.filePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  try { fs.chmodSync(path.dirname(filePath), 0o700); } catch {}
  const db = new DatabaseSync(filePath);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS mail_domains (
      id INTEGER PRIMARY KEY,
      domain TEXT NOT NULL UNIQUE,
      provider TEXT,
      country TEXT,
      source TEXT NOT NULL DEFAULT 'manual',
      provenance_status TEXT NOT NULL DEFAULT 'unknown',
      mx_status TEXT NOT NULL DEFAULT 'not_checked',
      spf_status TEXT NOT NULL DEFAULT 'not_checked',
      dmarc_status TEXT NOT NULL DEFAULT 'not_checked',
      last_checked_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mail_scans (
      id INTEGER PRIMARY KEY,
      domain_id INTEGER NOT NULL REFERENCES mail_domains(id) ON DELETE CASCADE,
      checked_at TEXT NOT NULL,
      result_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mail_scans_domain_checked
      ON mail_scans(domain_id, checked_at DESC);
  `);
  try { fs.chmodSync(filePath, 0o600); } catch {}

  const insertDomain = db.prepare(`
    INSERT INTO mail_domains
      (domain, provider, country, source, provenance_status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(domain) DO UPDATE SET
      provider = COALESCE(excluded.provider, mail_domains.provider),
      country = COALESCE(excluded.country, mail_domains.country),
      updated_at = excluded.updated_at
  `);
  const selectDomain = db.prepare("SELECT * FROM mail_domains WHERE domain = ?");
  const selectById = db.prepare("SELECT * FROM mail_domains WHERE id = ?");
  const insertScan = db.prepare("INSERT INTO mail_scans (domain_id, checked_at, result_json) VALUES (?, ?, ?)");
  const updateScan = db.prepare(`
    UPDATE mail_domains SET mx_status = ?, spf_status = ?, dmarc_status = ?,
      last_checked_at = ?, updated_at = ? WHERE id = ?
  `);

  function addDomain(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw storeError("INVALID_DOMAIN_RECORD", "Domain record must be an object");
    }
    const domain = normalizeDomain(input.domain);
    const provider = input.provider == null ? findProvider(domain)?.provider || null : String(input.provider).slice(0, 120);
    const country = input.country == null ? findProvider(domain)?.country || null : String(input.country).slice(0, 2).toUpperCase();
    const source = String(input.source || "manual").slice(0, 80);
    const provenanceStatus = String(input.provenanceStatus || "unknown").slice(0, 40);
    const now = new Date().toISOString();
    insertDomain.run(domain, provider, country, source, provenanceStatus, now, now);
    return selectDomain.get(domain);
  }

  function getDomain(input) {
    return selectDomain.get(normalizeDomain(input)) || null;
  }

  function listDomains(limit = 200) {
    const safeLimit = Number.isSafeInteger(Number(limit)) && Number(limit) > 0
      ? Math.min(Number(limit), 1000) : 200;
    return db.prepare("SELECT * FROM mail_domains ORDER BY domain LIMIT ?").all(safeLimit);
  }

  function recordScan(input, result) {
    const domain = normalizeDomain(input);
    if (!result || result.domain !== domain || typeof result.checkedAt !== "string") {
      throw storeError("INVALID_SCAN_RESULT", "Scan result must match the domain and include checkedAt");
    }
    const row = selectDomain.get(domain);
    if (!row) throw storeError("DOMAIN_NOT_FOUND", "Domain must be registered before scanning");
    db.exec("BEGIN IMMEDIATE");
    try {
      insertScan.run(row.id, result.checkedAt, JSON.stringify(result));
      updateScan.run(result.mx?.status || "unknown", result.spf?.status || "unknown",
        result.dmarc?.status || "unknown", result.checkedAt, new Date().toISOString(), row.id);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return { ...selectById.get(row.id), latestScan: result };
  }

  function getLatestScan(input) {
    const row = selectDomain.get(normalizeDomain(input));
    if (!row) return null;
    const scan = db.prepare("SELECT result_json FROM mail_scans WHERE domain_id = ? ORDER BY checked_at DESC, id DESC LIMIT 1").get(row.id);
    return scan ? JSON.parse(scan.result_json) : null;
  }

  function close() { db.close(); }

  return Object.freeze({ addDomain, getDomain, listDomains, recordScan, getLatestScan, close });
}

module.exports = { createMailStore };
