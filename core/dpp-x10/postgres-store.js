"use strict";

const HASH_RE = /^[a-f0-9]{64}$/;
const SNAPSHOT_SCHEMA = "samurai-dpp-product-snapshot/v1";

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function isIsoTimestamp(value) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return false;
  try { return new Date(value).toISOString() === value; } catch { return false; }
}

function validatePassportPair(passport, version) {
  if (!passport || !version || passport.schema !== "samurai-dpp-passport/v1" ||
      typeof passport.passportId !== "string" || !passport.passportId ||
      passport.currentVersion !== 1 || passport.contentHash !== version.contentHash ||
      passport.createdAt !== version.createdAt ||
      version.passportId !== passport.passportId || version.version !== 1 ||
      version.previousVersionHash !== "0".repeat(64) ||
      !HASH_RE.test(version.contentHash) || !isIsoTimestamp(version.createdAt) ||
      !version.snapshot || version.snapshot.schema !== SNAPSHOT_SCHEMA) {
    fail("DPP_POSTGRES_RECORD_INVALID");
  }
}

function validateAppend(passportId, expectedVersion, version, current) {
  if (!current || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1 ||
      !version || version.passportId !== passportId ||
      version.version !== expectedVersion + 1 ||
      version.previousVersionHash !== current.content_hash.trim() ||
      !HASH_RE.test(version.contentHash) || !isIsoTimestamp(version.createdAt) ||
      typeof version.actorId !== "string" || !version.actorId.trim() ||
      !version.snapshot || version.snapshot.schema !== SNAPSHOT_SCHEMA) {
    fail("DPP_POSTGRES_APPEND_INVALID");
  }
}

function toIso(value) {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) fail("DPP_POSTGRES_STORAGE_CORRUPT");
    return value.toISOString();
  }
  if (typeof value === "string" && Number.isFinite(Date.parse(value))) {
    const iso = new Date(value).toISOString();
    return iso;
  }
  fail("DPP_POSTGRES_STORAGE_CORRUPT");
}

function mapVersion(row) {
  let snapshot = row.snapshot;
  if (typeof snapshot === "string") {
    try { snapshot = JSON.parse(snapshot); } catch { fail("DPP_POSTGRES_STORAGE_CORRUPT"); }
  }
  return {
    passportId: row.passport_id,
    version: Number(row.version),
    previousVersionHash: String(row.previous_version_hash).trim(),
    actorId: row.actor_id,
    createdAt: toIso(row.created_at),
    snapshot,
    contentHash: String(row.content_hash).trim()
  };
}

function createPostgresDppStore({ pool, schema = "samurai_dpp" } = {}) {
  if (!pool || typeof pool.connect !== "function") fail("DPP_POSTGRES_POOL_INVALID");
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) fail("DPP_POSTGRES_SCHEMA_INVALID");
  const table = name => `"${schema}"."${name}"`;
  const passports = table("passports");
  const versions = table("passport_versions");
  const outbox = table("witness_outbox");

  async function enqueueWitnessEvent(client, version) {
    const eventId = `${version.passportId}#${version.version}`;
    const payload = {
      schema: "samurai-dpp-witness-event/v1",
      eventId,
      passportId: version.passportId,
      passportVersion: version.version,
      contentHash: version.contentHash,
      previousContentHash: version.previousVersionHash,
      createdAt: version.createdAt
    };
    await client.query(
      `INSERT INTO ${outbox}
       (event_id, passport_id, passport_version, content_hash, previous_content_hash, payload)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [eventId, version.passportId, version.version, version.contentHash,
        version.previousVersionHash, JSON.stringify(payload)]
    );
  }



  async function withClient(work) {
    const client = await pool.connect();
    try { return await work(client); }
    finally { client.release(); }
  }

  async function createPassport({ passport, version } = {}) {
    validatePassportPair(passport, version);
    try {
      return await withClient(async client => {
        await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
        try {
          await client.query(
            `INSERT INTO ${passports} (passport_id, schema_version, created_at, current_version, content_hash)
             VALUES ($1, $2, $3::timestamptz, $4, $5)`,
            [passport.passportId, passport.schema, passport.createdAt, 1, passport.contentHash]
          );
          await client.query(
            `INSERT INTO ${versions}
             (passport_id, version, previous_version_hash, content_hash, actor_id, created_at, snapshot)
             VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::jsonb)`,
            [version.passportId, version.version, version.previousVersionHash,
              version.contentHash, version.actorId, version.createdAt, JSON.stringify(version.snapshot)]
          );
          await enqueueWitnessEvent(client, version);
          await client.query("COMMIT");
          return { ok: true };
        } catch (error) {
          await client.query("ROLLBACK");
          if (["23505", "40001", "40P01"].includes(error.code)) return { ok: false };
          throw error;
        }
      });
    } catch (error) {
      throw error;
    }
  }

  async function getPassport(passportId) {
    return withClient(async client => {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      try {
        const head = await client.query(
          `SELECT passport_id, schema_version, created_at, current_version, content_hash
             FROM ${passports} WHERE passport_id = $1`,
          [passportId]
        );
        if (head.rowCount === 0) {
          await client.query("COMMIT");
          return null;
        }
        const row = head.rows[0];
        const history = await client.query(
          `SELECT passport_id, version, previous_version_hash, content_hash, actor_id, created_at, snapshot
             FROM ${versions} WHERE passport_id = $1 ORDER BY version ASC`,
          [passportId]
        );
        const record = {
          passport: {
            schema: row.schema_version,
            passportId: row.passport_id,
            createdAt: toIso(row.created_at),
            currentVersion: Number(row.current_version),
            contentHash: String(row.content_hash).trim()
          },
          versions: history.rows.map(mapVersion)
        };
        await client.query("COMMIT");
        return record;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    });
  }

  async function appendVersion({ passportId, expectedVersion, version } = {}) {
    if (typeof passportId !== "string" || !passportId ||
        !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
      fail("DPP_POSTGRES_APPEND_INVALID");
    }
    try {
      return await withClient(async client => {
        await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
        try {
          const result = await client.query(
            `SELECT current_version, content_hash FROM ${passports}
             WHERE passport_id = $1 FOR UPDATE`,
            [passportId]
          );
          if (result.rowCount !== 1 || Number(result.rows[0].current_version) !== expectedVersion) {
            await client.query("ROLLBACK");
            return { ok: false };
          }
          const current = result.rows[0];
          validateAppend(passportId, expectedVersion, version, current);
          await client.query(
            `INSERT INTO ${versions}
             (passport_id, version, previous_version_hash, content_hash, actor_id, created_at, snapshot)
             VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::jsonb)`,
            [version.passportId, version.version, version.previousVersionHash,
              version.contentHash, version.actorId, version.createdAt, JSON.stringify(version.snapshot)]
          );
          const updated = await client.query(
            `UPDATE ${passports}
                SET current_version = $2, content_hash = $3
              WHERE passport_id = $1 AND current_version = $4 AND content_hash = $5`,
            [passportId, version.version, version.contentHash, expectedVersion, current.content_hash]
          );
          if (updated.rowCount !== 1) {
            await client.query("ROLLBACK");
            return { ok: false };
          }
          await enqueueWitnessEvent(client, version);
          await client.query("COMMIT");
          return { ok: true };
        } catch (error) {
          await client.query("ROLLBACK");
          if (["23505", "40001", "40P01"].includes(error.code)) return { ok: false };
          throw error;
        }
      });
    } catch (error) {
      throw error;
    }
  }

  async function claimWitnessEvents({ limit = 20, leaseMs = 30000 } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
        !Number.isSafeInteger(leaseMs) || leaseMs < 1000 || leaseMs > 300000) {
      fail("DPP_WITNESS_CLAIM_OPTIONS_INVALID");
    }
    return withClient(async client => {
      await client.query("BEGIN");
      try {
        const result = await client.query(
          `WITH picked AS (
             SELECT event_id FROM ${outbox}
              WHERE available_at <= now()
                AND (status = 'PENDING' OR (status = 'PROCESSING' AND lease_until < now()))
              ORDER BY created_at, event_id
              FOR UPDATE SKIP LOCKED
              LIMIT $1
           )
           UPDATE ${outbox} AS event
              SET status = 'PROCESSING', attempts = event.attempts + 1,
                  lease_until = now() + ($2::bigint * interval '1 millisecond'),
                  updated_at = now()
             FROM picked
            WHERE event.event_id = picked.event_id
           RETURNING event.event_id, event.payload, event.content_hash,
                     event.previous_content_hash, event.attempts, event.lease_until`,
          [limit, leaseMs]
        );
        await client.query("COMMIT");
        return result.rows.map(row => ({
          eventId: row.event_id,
          payload: row.payload,
          contentHash: String(row.content_hash).trim(),
          previousContentHash: String(row.previous_content_hash).trim(),
          attempts: Number(row.attempts),
          leaseUntil: toIso(row.lease_until)
        }));
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    });
  }

  async function finishWitnessEvent({ eventId, status, receipt = null, errorCode = null } = {}) {
    if (typeof eventId !== "string" || !eventId ||
        !["ANCHORED", "CONFLICT", "ROLLBACK_DETECTED", "PENDING"].includes(status) ||
        (receipt !== null && (!receipt || typeof receipt !== "object" || Array.isArray(receipt))) ||
        (errorCode !== null && (typeof errorCode !== "string" || !/^[A-Z0-9_]{1,96}$/.test(errorCode)))) {
      fail("DPP_WITNESS_FINISH_INVALID");
    }
    if (status === "ANCHORED" && !receipt) fail("DPP_WITNESS_RECEIPT_REQUIRED");
    const result = await pool.query(
      `UPDATE ${outbox}
          SET status = $2, witness_receipt = $3::jsonb, last_error_code = $4,
              lease_until = NULL, available_at = CASE WHEN $2 = 'PENDING'
                THEN now() + interval '5 seconds' ELSE available_at END,
              updated_at = now()
        WHERE event_id = $1 AND status = 'PROCESSING'`,
      [eventId, status, receipt === null ? null : JSON.stringify(receipt), errorCode]
    );
    return result.rowCount === 1;
  }

  async function getWitnessEvent(eventId) {
    if (typeof eventId !== "string" || !eventId) fail("DPP_WITNESS_EVENT_ID_INVALID");
    const result = await pool.query(
      `SELECT event_id, passport_id, passport_version, content_hash, status,
              attempts, witness_receipt, last_error_code, created_at, updated_at
         FROM ${outbox} WHERE event_id = $1`,
      [eventId]
    );
    if (result.rowCount === 0) return null;
    const row = result.rows[0];
    return {
      eventId: row.event_id,
      passportId: row.passport_id,
      passportVersion: Number(row.passport_version),
      contentHash: String(row.content_hash).trim(),
      status: row.status,
      attempts: Number(row.attempts),
      witnessReceipt: row.witness_receipt,
      lastErrorCode: row.last_error_code,
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at)
    };
  }

  async function listWitnessEvents({ passportId, limit = 100 } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) fail("DPP_WITNESS_LIST_OPTIONS_INVALID");
    const result = await pool.query(
      `SELECT event_id FROM ${outbox}
        WHERE ($1::text IS NULL OR passport_id = $1)
        ORDER BY passport_version ASC, created_at ASC
        LIMIT $2`,
      [passportId ?? null, limit]
    );
    const events = [];
    for (const row of result.rows) events.push(await getWitnessEvent(row.event_id));
    return events;
  }

  return Object.freeze({
    createPassport, getPassport, appendVersion,
    claimWitnessEvents, finishWitnessEvent, getWitnessEvent, listWitnessEvents
  });
}

module.exports = { createPostgresDppStore };
