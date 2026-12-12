"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const DEFAULT_LEASE_MS = 30_000;

function nowIso(now = Date.now()) {
  return new Date(now).toISOString();
}

class TelegramDeliveryStore {
  constructor({ dbPath, leaseMs = DEFAULT_LEASE_MS } = {}) {
    if (!dbPath) throw new Error("dbPath is required");
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.dbPath = dbPath;
    this.leaseMs = Math.max(1_000, Number(leaseMs) || DEFAULT_LEASE_MS);
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA synchronous = FULL");
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.db.exec(\`
      CREATE TABLE IF NOT EXISTS telegram_delivery_events (
        event_key TEXT PRIMARY KEY,
        claim_token TEXT,
        lead_id TEXT,
        lead_seed_json TEXT,
        state TEXT NOT NULL CHECK (state IN ('processing','failed','completed','reply_sending','reply_unknown')),
        delivery_state TEXT NOT NULL CHECK (delivery_state IN ('not_started','attempting','sent','unknown')),
        payload_json TEXT,
        lease_until INTEGER,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS telegram_delivery_state_idx
        ON telegram_delivery_events(state, lease_until);
    \`);
    const columns = new Set(this.db.prepare("PRAGMA table_info(telegram_delivery_events)").all().map(row => row.name));
    if (!columns.has("lead_seed_json")) {
      this.db.exec("ALTER TABLE telegram_delivery_events ADD COLUMN lead_seed_json TEXT");
    }

    this.statements = {
      get: this.db.prepare("SELECT * FROM telegram_delivery_events WHERE event_key = ?"),
      listAll: this.db.prepare("SELECT * FROM telegram_delivery_events ORDER BY created_at, event_key"),
      insert: this.db.prepare(\`
        INSERT INTO telegram_delivery_events
          (event_key, claim_token, lead_id, lead_seed_json, state, delivery_state, payload_json, lease_until, created_at, updated_at)
        VALUES (?, ?, NULL, ?, 'processing', 'not_started', NULL, ?, ?, ?)
        ON CONFLICT(event_key) DO NOTHING
      \`),
      retryFailed: this.db.prepare(\`
        UPDATE telegram_delivery_events
        SET state='processing', claim_token=?, lead_seed_json=COALESCE(?, lead_seed_json),
            lease_until=?, error=NULL, updated_at=?
        WHERE event_key=? AND state='failed' AND delivery_state='not_started'
      \`),
      renew: this.db.prepare(\`
        UPDATE telegram_delivery_events
        SET lease_until=?, updated_at=?
        WHERE event_key=? AND state IN ('processing','reply_sending')
          AND claim_token=? AND lease_until IS NOT NULL AND lease_until > ?
      \`),
      analyzed: this.db.prepare(\`
        UPDATE telegram_delivery_events
        SET lead_id=?, state=?, delivery_state=?, payload_json=?, lease_until=?, error=NULL, updated_at=?
        WHERE event_key=? AND state='processing' AND claim_token=? AND lease_until > ?
      \`),
      sent: this.db.prepare(\`
        UPDATE telegram_delivery_events
        SET state='completed', delivery_state='sent', lease_until=NULL, error=NULL, updated_at=?
        WHERE event_key=? AND state='reply_sending' AND delivery_state='attempting'
          AND claim_token=? AND lease_until IS NOT NULL AND lease_until > ?
      \`),
      unknown: this.db.prepare(\`
        UPDATE telegram_delivery_events
        SET state='reply_unknown', delivery_state='unknown', lease_until=NULL, error=?, updated_at=?
        WHERE event_key=? AND state='reply_sending' AND delivery_state='attempting'
          AND claim_token=? AND lease_until IS NOT NULL AND lease_until > ?
      \`),
      failed: this.db.prepare(\`
        UPDATE telegram_delivery_events
        SET state='failed', lease_until=NULL, error=?, updated_at=?
        WHERE event_key=? AND state='processing' AND claim_token=? AND lease_until IS NOT NULL AND lease_until > ?
      \`),
      expiredProcessing: this.db.prepare(\`
        UPDATE telegram_delivery_events
        SET state='failed', lease_until=NULL, error='processing lease expired', updated_at=?
        WHERE state='processing' AND lease_until IS NOT NULL AND lease_until <= ?
      \`),
      expiredSending: this.db.prepare(\`
        UPDATE telegram_delivery_events
        SET state='reply_unknown', delivery_state='unknown', lease_until=NULL,
            error='send outcome unknown after lease expiry', updated_at=?
        WHERE state='reply_sending' AND lease_until IS NOT NULL AND lease_until <= ?
      \`),
      unknowns: this.db.prepare(\`
        SELECT * FROM telegram_delivery_events
        WHERE state='reply_unknown'
        ORDER BY updated_at DESC LIMIT ?
      \`),
      legacyInsert: this.db.prepare(\`
        INSERT INTO telegram_delivery_events
          (event_key, claim_token, lead_id, lead_seed_json, state, delivery_state, payload_json, lease_until, error, created_at, updated_at)
        VALUES (?, NULL, ?, NULL, ?, ?, ?, NULL, ?, ?, ?)
        ON CONFLICT(event_key) DO NOTHING
      \`)
    };
  }

  transaction(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  claim(eventKey, now = Date.now(), leadSeed = null) {
    if (!eventKey) throw new Error("eventKey is required");
    const seedJson = leadSeed && typeof leadSeed === "object" && !Array.isArray(leadSeed)
      ? JSON.stringify(leadSeed)
      : null;
    return this.transaction(() => {
      const stamp = nowIso(now);
      const leaseUntil = now + this.leaseMs;
      this.statements.expiredProcessing.run(stamp, now);
      this.statements.expiredSending.run(stamp, now);
      const claimToken = crypto.randomUUID();
      const inserted = this.statements.insert.run(eventKey, claimToken, seedJson, leaseUntil, stamp, stamp);
      let item = this.statements.get.get(eventKey);
      if (Number(inserted.changes) === 1) return { claimed: true, item, claimToken };
      if (item.state === "failed" && item.delivery_state === "not_started") {
        const retried = this.statements.retryFailed.run(claimToken, seedJson, leaseUntil, stamp, eventKey);
        item = this.statements.get.get(eventKey);
        return { claimed: Number(retried.changes) === 1, item, ...(Number(retried.changes) === 1 ? { claimToken } : {}) };
      }
      return { claimed: false, item };
    });
  }

  renewLease(eventKey, claimToken, now = Date.now()) {
    if (!claimToken) throw new Error("claimToken is required");
    const result = this.statements.renew.run(now + this.leaseMs, nowIso(now), eventKey, claimToken, now);
    return Number(result.changes) === 1;
  }

  markAnalyzed(eventKey, { claimToken, leadId = null, lead = null, reply = null, autoReply = false } = {}, now = Date.now()) {
    if (!claimToken) throw new Error("claimToken is required");
    const stamp = nowIso(now);
    const payload = JSON.stringify({
      lead: lead && typeof lead === "object" && !Array.isArray(lead) ? lead : null,
      reply,
      autoReply: Boolean(autoReply)
    });
    const result = this.statements.analyzed.run(
      leadId,
      autoReply ? "reply_sending" : "completed",
      autoReply ? "attempting" : "not_started",
      payload,
      autoReply ? now + this.leaseMs : null,
      stamp,
      eventKey,
      claimToken,
      now
    );
    if (Number(result.changes) !== 1) throw new Error("delivery event lease was lost or is not in processing state");
    return this.statements.get.get(eventKey);
  }

  markSent(eventKey, claimToken, now = Date.now()) {
    if (!claimToken) throw new Error("claimToken is required");
    const result = this.statements.sent.run(nowIso(now), eventKey, claimToken, now);
    if (Number(result.changes) !== 1) throw new Error("delivery event is not awaiting send confirmation");
    return this.statements.get.get(eventKey);
  }

  markUnknown(eventKey, error, claimToken, now = Date.now()) {
    if (!claimToken) throw new Error("claimToken is required");
    const result = this.statements.unknown.run(String(error || "unknown send outcome").slice(0, 1000), nowIso(now), eventKey, claimToken, now);
    if (Number(result.changes) !== 1) throw new Error("delivery event is not awaiting send confirmation");
    return this.statements.get.get(eventKey);
  }

  markFailed(eventKey, error, claimToken, now = Date.now()) {
    if (!claimToken) throw new Error("claimToken is required");
    const result = this.statements.failed.run(String(error || "processing failed").slice(0, 1000), nowIso(now), eventKey, claimToken, now);
    if (Number(result.changes) !== 1) throw new Error("delivery event lease was lost or is not in processing state");
    return this.statements.get.get(eventKey);
  }

  recoverExpired(now = Date.now()) {
    const stamp = nowIso(now);
    return this.transaction(() => ({
      processingFailed: Number(this.statements.expiredProcessing.run(stamp, now).changes),
      sendsQuarantined: Number(this.statements.expiredSending.run(stamp, now).changes)
    }));
  }

  importLegacy(rows = []) {
    let imported = 0;
    this.transaction(() => {
      for (const row of rows) {
        if (!row?.eventKey) continue;
        const status = String(row.status || "");
        let state = "failed";
        let deliveryState = "not_started";
        if (status === "completed") {
          state = "completed";
          deliveryState = row.replyDelivery === "sent" ? "sent" : "not_started";
        } else if (status === "reply_sending" || status === "reply_unknown" || row.replyDelivery === "unknown" || row.replyDelivery === "attempting") {
          state = "reply_unknown";
          deliveryState = "unknown";
        } else if (status === "failed") {
          state = "failed";
        }
        const stamp = row.updatedAt || row.createdAt || nowIso();
        const result = this.statements.legacyInsert.run(
          row.eventKey, row.id || null, state, deliveryState,
          row.reply ? JSON.stringify({ reply: row.reply }) : null,
          state === "reply_unknown" ? "legacy send state requires reconciliation" : null,
          row.createdAt || stamp, stamp
        );
        imported += Number(result.changes);
      }
    });
    return imported;
  }

  listAll() {
    return this.statements.listAll.all();
  }

  listUnknown(limit = 100) {
    return this.statements.unknowns.all(Math.max(1, Math.min(Number(limit) || 100, 500)));
  }

  get(eventKey) {
    return this.statements.get.get(eventKey) || null;
  }

  close() {
    this.db.close();
  }
}

module.exports = { TelegramDeliveryStore };
