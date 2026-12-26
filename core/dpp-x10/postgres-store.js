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

  return Object.freeze({ createPassport, getPassport, appendVersion });
}

module.exports = { createPostgresDppStore };
