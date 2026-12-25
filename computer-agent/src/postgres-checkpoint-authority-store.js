"use strict";
const ZERO_HASH = "0".repeat(64);
const TABLE = "samurai_checkpoint_authority_records";
function fail(code) { throw Object.assign(new Error(code), { code }); }
function validId(v) { return typeof v === "string" && v.length > 0 && v.length <= 128 && v === v.trim(); }
function validHash(v) { return typeof v === "string" && /^[a-f0-9]{64}$/.test(v); }
function mapRow(row) {
  if (!row || !row.checkpoint || typeof row.checkpoint !== "object" || !validHash(row.checkpoint_hash))
    fail("CHECKPOINT_AUTHORITY_STORAGE_CORRUPT");
  return { checkpoint: row.checkpoint, checkpointHash: row.checkpoint_hash };
}
function createPostgresCheckpointAuthorityStore({ pool } = {}) {
  if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function")
    fail("CHECKPOINT_AUTHORITY_POSTGRES_POOL_INVALID");
  async function getLatest(ledgerId) {
    if (!validId(ledgerId)) fail("CHECKPOINT_AUTHORITY_LEDGER_ID_INVALID");
    const sql = "SELECT ledger_id, authority_sequence, checkpoint, checkpoint_hash FROM " + TABLE +
      " WHERE ledger_id = $1 ORDER BY authority_sequence DESC LIMIT 1";
    const r = await pool.query(sql, [ledgerId]);
    return r.rows.length ? mapRow(r.rows[0]) : null;
  }
  async function getHistory(ledgerId) {
    if (!validId(ledgerId)) fail("CHECKPOINT_AUTHORITY_LEDGER_ID_INVALID");
    const sql = "SELECT ledger_id, authority_sequence, checkpoint, checkpoint_hash FROM " + TABLE +
      " WHERE ledger_id = $1 ORDER BY authority_sequence ASC LIMIT 1001";
    const r = await pool.query(sql, [ledgerId]);
    if (r.rows.length > 1000) fail("CHECKPOINT_AUTHORITY_HISTORY_LIMIT");
    return r.rows.map(mapRow);
  }
  async function appendIfCurrent({ ledgerId, expectedAuthoritySequence, record } = {}) {
    if (!validId(ledgerId) || !Number.isSafeInteger(expectedAuthoritySequence) ||
        expectedAuthoritySequence < 0 || !record || !record.checkpoint ||
        record.checkpoint.ledgerId !== ledgerId ||
        record.checkpoint.authoritySequence !== expectedAuthoritySequence + 1 ||
        !validHash(record.checkpointHash) || !validHash(record.checkpoint.ledgerHeadHash) ||
        (expectedAuthoritySequence === 0 && record.checkpoint.previousCheckpointHash !== ZERO_HASH) ||
        !validHash(record.checkpoint.previousCheckpointHash))
      fail("CHECKPOINT_AUTHORITY_APPEND_INVALID");
    const client = await pool.connect();
    let began = false;
    try {
      await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE"); began = true;
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [ledgerId]);
      const currentSql = "SELECT authority_sequence, checkpoint_hash FROM " + TABLE +
        " WHERE ledger_id = $1 ORDER BY authority_sequence DESC LIMIT 1 FOR UPDATE";
      const r = await client.query(currentSql, [ledgerId]);
      const current = r.rows[0] || null;
      const actualSequence = current ? Number(current.authority_sequence) : 0;
      const actualHash = current ? current.checkpoint_hash : ZERO_HASH;
      if (actualSequence !== expectedAuthoritySequence ||
          record.checkpoint.previousCheckpointHash !== actualHash) {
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
