"use strict";
const crypto = require("node:crypto");
const { canonical } = require("./evidence-trust-store");
const ZERO_HASH = "0".repeat(64);
const TABLE = "samurai_checkpoint_authority_records";
function fail(code) { throw Object.assign(new Error(code), { code }); }
function validId(v) { return typeof v === "string" && v.length > 0 && v.length <= 128 && v === v.trim(); }
function validHash(v) { return typeof v === "string" && /^[a-f0-9]{64}$/.test(v); }
function checkpointDigest(checkpoint) {
  return crypto.createHash("sha256").update(canonical(checkpoint)).digest("hex");
}
function mapRow(row) {
  const cp = row && row.checkpoint;
  if (!row || !cp || typeof cp !== "object" || Array.isArray(cp) ||
      !validId(row.ledger_id) || !validHash(row.checkpoint_hash) ||
      !Number.isSafeInteger(Number(row.authority_sequence)) ||
      !Number.isSafeInteger(Number(row.ledger_sequence)) ||
      !validHash(row.ledger_head_hash) || !validHash(row.previous_checkpoint_hash) ||
      cp.ledgerId !== row.ledger_id ||
      cp.authoritySequence !== Number(row.authority_sequence) ||
      cp.ledgerSequence !== Number(row.ledger_sequence) ||
      cp.ledgerHeadHash !== row.ledger_head_hash ||
      cp.previousCheckpointHash !== row.previous_checkpoint_hash ||
      checkpointDigest(cp) !== row.checkpoint_hash)
    fail("CHECKPOINT_AUTHORITY_STORAGE_CORRUPT");
  return { checkpoint: cp, checkpointHash: row.checkpoint_hash };
}
function createPostgresCheckpointAuthorityStore({ pool } = {}) {
  if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function")
    fail("CHECKPOINT_AUTHORITY_POSTGRES_POOL_INVALID");
  async function getLatest(ledgerId) {
    if (!validId(ledgerId)) fail("CHECKPOINT_AUTHORITY_LEDGER_ID_INVALID");
    const sql = "SELECT ledger_id, authority_sequence, ledger_sequence, ledger_head_hash," +
      " previous_checkpoint_hash, checkpoint, checkpoint_hash FROM " + TABLE +
      " WHERE ledger_id = $1 ORDER BY authority_sequence DESC LIMIT 1";
    const r = await pool.query(sql, [ledgerId]);
    return r.rows.length ? mapRow(r.rows[0]) : null;
  }
  async function getHistory(ledgerId) {
    if (!validId(ledgerId)) fail("CHECKPOINT_AUTHORITY_LEDGER_ID_INVALID");
    const sql = "SELECT ledger_id, authority_sequence, ledger_sequence, ledger_head_hash," +
      " previous_checkpoint_hash, checkpoint, checkpoint_hash FROM " + TABLE +
      " WHERE ledger_id = $1 ORDER BY authority_sequence ASC LIMIT 1001";
    const r = await pool.query(sql, [ledgerId]);
    if (r.rows.length > 1000) fail("CHECKPOINT_AUTHORITY_HISTORY_LIMIT");
    return r.rows.map(mapRow);
  }
  async function appendIfCurrent({ ledgerId, expectedAuthoritySequence, record } = {}) {
    if (!validId(ledgerId) || !Number.isSafeInteger(expectedAuthoritySequence) ||
        expectedAuthoritySequence < 0 || !record || !record.checkpoint ||
        record.checkpoint.ledgerId !== ledgerId ||
        !Number.isSafeInteger(record.checkpoint.authoritySequence) ||
        !Number.isSafeInteger(record.checkpoint.ledgerSequence) || record.checkpoint.ledgerSequence < 0 ||
        !validHash(record.checkpointHash) || !validHash(record.checkpoint.ledgerHeadHash) ||
        !validHash(record.checkpoint.previousCheckpointHash) ||
        checkpointDigest(record.checkpoint) !== record.checkpointHash)
      fail("CHECKPOINT_AUTHORITY_APPEND_INVALID");
    if (record.checkpoint.authoritySequence !== expectedAuthoritySequence + 1) return { ok: false };
    if (expectedAuthoritySequence === 0 && record.checkpoint.previousCheckpointHash !== ZERO_HASH)
      return { ok: false };
    const client = await pool.connect();
    let began = false;
    try {
      await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE"); began = true;
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [ledgerId]);
      const currentSql = "SELECT authority_sequence, ledger_sequence, checkpoint_hash FROM " + TABLE +
        " WHERE ledger_id = $1 ORDER BY authority_sequence DESC LIMIT 1 FOR UPDATE";
      const r = await client.query(currentSql, [ledgerId]);
      const current = r.rows[0] || null;
      const actualSequence = current ? Number(current.authority_sequence) : 0;
      const actualHash = current ? current.checkpoint_hash : ZERO_HASH;
      const actualLedgerSequence = current ? Number(current.ledger_sequence) : -1;
      if (actualSequence !== expectedAuthoritySequence ||
          record.checkpoint.previousCheckpointHash !== actualHash ||
          record.checkpoint.ledgerSequence <= actualLedgerSequence) {
        await client.query("ROLLBACK"); began = false; return { ok: false };
      }
      const insertSql = "INSERT INTO " + TABLE +
        " (ledger_id, authority_sequence, ledger_sequence, ledger_head_hash," +
        " previous_checkpoint_hash, checkpoint_hash, checkpoint)" +
        " VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)";
      await client.query(insertSql,
        [ledgerId, record.checkpoint.authoritySequence, record.checkpoint.ledgerSequence,
          record.checkpoint.ledgerHeadHash, record.checkpoint.previousCheckpointHash,
          record.checkpointHash, JSON.stringify(record.checkpoint)]);
      await client.query("COMMIT"); began = false; return { ok: true };
    } catch (error) {
      if (began) { try { await client.query("ROLLBACK"); } catch {} }
      if (error && ["23505", "40001", "40P01"].includes(error.code)) return { ok: false };
      throw error;
    } finally { client.release(); }
  }
  return Object.freeze({ getLatest, getHistory, appendIfCurrent });
}
module.exports = { createPostgresCheckpointAuthorityStore };
