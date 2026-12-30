"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MIN_NODE = [22, 13, 0];
const MIGRATIONS = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','disabled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (tenant_id, id)
      );

      CREATE TABLE IF NOT EXISTS roles (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (tenant_id, name),
        UNIQUE (tenant_id, id)
      );

      CREATE TABLE IF NOT EXISTS user_roles (
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role_id TEXT NOT NULL,
        granted_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, user_id, role_id),
        FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE,
        FOREIGN KEY (tenant_id, role_id) REFERENCES roles(tenant_id, id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS webauthn_credentials (
        credential_id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        public_key TEXT NOT NULL,
        sign_count INTEGER NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
        transports_json TEXT NOT NULL DEFAULT '[]',
        backup_eligible INTEGER NOT NULL DEFAULT 0 CHECK (backup_eligible IN (0,1)),
        backup_state INTEGER NOT NULL DEFAULT 0 CHECK (backup_state IN (0,1)),
        created_at TEXT NOT NULL,
        last_used_at TEXT,
        revoked_at TEXT,
        FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_credentials_user
        ON webauthn_credentials(tenant_id, user_id, revoked_at);

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        secret_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        rotated_from TEXT,
        revoked_at TEXT,
        FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE,
        FOREIGN KEY (rotated_from) REFERENCES sessions(id)
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_user
        ON sessions(tenant_id, user_id, expires_at, revoked_at);

      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        actor_user_id TEXT,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT,
        request_id TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (tenant_id, actor_user_id) REFERENCES users(tenant_id, id)
      );

      CREATE INDEX IF NOT EXISTS idx_audit_tenant_created
        ON audit_events(tenant_id, created_at, id);

      CREATE TRIGGER IF NOT EXISTS audit_events_no_update
      BEFORE UPDATE ON audit_events
      BEGIN
        SELECT RAISE(ABORT, 'audit_events are append-only');
      END;

      CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
      BEFORE DELETE ON audit_events
      BEGIN
        SELECT RAISE(ABORT, 'audit_events are append-only');
      END;
    `
  }
];

function assertRuntime() {
  const actual = process.versions.node.split(".").map(Number);
  const supported = actual[0] > MIN_NODE[0] ||
    (actual[0] === MIN_NODE[0] && (actual[1] > MIN_NODE[1] ||
      (actual[1] === MIN_NODE[1] && actual[2] >= MIN_NODE[2])));
  if (!supported) {
    const error = new Error("SAMURAI Identity SQLite requires Node.js >= 22.13.0 (node:sqlite)");
    error.code = "IDENTITY_NODE_VERSION_UNSUPPORTED";
    throw error;
  }
}

function timestamp(value) {
  const date = value == null ? new Date() : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError("Invalid timestamp");
  return date.toISOString();
}

function jsonObject(value) {
  if (value == null) return "{}";
  if (typeof value !== "object" || Array.isArray(value)) throw new TypeError("metadata must be an object");
  return JSON.stringify(value);
}

function openIdentityStore({ filename } = {}) {
  assertRuntime();
  if (!filename || typeof filename !== "string") {
    throw new TypeError("An explicit identity database filename is required");
  }

  const absolutePath = path.resolve(filename);
  if (absolutePath === path.parse(absolutePath).root) throw new Error("Refusing to use filesystem root as database path");

  const dataDirectory = path.dirname(absolutePath);
  fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") {
    const directoryMode = fs.statSync(dataDirectory).mode & 0o777;
    if ((directoryMode & 0o077) !== 0) {
      throw new Error("Identity database directory must be owner-only (0700 or stricter) to protect SQLite WAL/SHM files");
    }
  }
  if (fs.existsSync(absolutePath) && fs.lstatSync(absolutePath).isSymbolicLink()) {
    throw new Error("Identity database path must not be a symbolic link");
  }
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(absolutePath);
  if (process.platform !== "win32") {
    try {
      fs.chmodSync(absolutePath, 0o600);
      const fileMode = fs.statSync(absolutePath).mode & 0o777;
      if ((fileMode & 0o077) !== 0) {
        throw new Error("Identity database file must be owner-only (0600 or stricter)");
      }
    } catch (error) {
      db.close();
      throw error;
    }
  }

  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = FULL");
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);

  for (const migration of MIGRATIONS) {
    // Re-check after acquiring the write lock so concurrent initializers do not
    // both attempt to insert the same migration version.
    db.exec("BEGIN IMMEDIATE");
    try {
      const alreadyApplied = db.prepare(
        "SELECT 1 FROM schema_migrations WHERE version = ?"
      ).get(migration.version);
      if (alreadyApplied) {
        db.exec("COMMIT");
        continue;
      }
      db.exec(migration.sql);
      db.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)")
        .run(migration.version, new Date().toISOString());
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      db.close();
      throw error;
    }
  }

  const statements = {
    createUser: db.prepare(`INSERT INTO users(id, tenant_id, status, created_at, updated_at)
      VALUES (?, ?, 'active', ?, ?)`),
    getUser: db.prepare("SELECT id, tenant_id, status, created_at, updated_at FROM users WHERE tenant_id = ? AND id = ?"),
    updateUserStatus: db.prepare("UPDATE users SET status = ?, updated_at = ? WHERE tenant_id = ? AND id = ?"),
    activeUser: db.prepare("SELECT id FROM users WHERE tenant_id = ? AND id = ? AND status = 'active'"),
    createRole: db.prepare("INSERT INTO roles(id, tenant_id, name, created_at) VALUES (?, ?, ?, ?)"),
    assignRole: db.prepare("INSERT INTO user_roles(tenant_id, user_id, role_id, granted_at) VALUES (?, ?, ?, ?)"),
    listRoles: db.prepare(`SELECT r.id, r.name FROM roles r
      INNER JOIN user_roles ur ON ur.tenant_id = r.tenant_id AND ur.role_id = r.id
      WHERE ur.tenant_id = ? AND ur.user_id = ? ORDER BY r.name`),
    addCredential: db.prepare(`INSERT INTO webauthn_credentials
      (credential_id, tenant_id, user_id, public_key, sign_count, transports_json, backup_eligible, backup_state, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    getCredential: db.prepare(`SELECT c.credential_id, c.tenant_id, c.user_id, c.public_key, c.sign_count,
      c.transports_json, c.backup_eligible, c.backup_state, c.created_at, c.last_used_at
      FROM webauthn_credentials c
      INNER JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id
      WHERE c.tenant_id = ? AND c.credential_id = ? AND c.revoked_at IS NULL AND u.status = 'active'`),
    revokeCredential: db.prepare("UPDATE webauthn_credentials SET revoked_at = ? WHERE tenant_id = ? AND user_id = ? AND credential_id = ? AND revoked_at IS NULL"),
    createSession: db.prepare(`INSERT INTO sessions(id, tenant_id, user_id, secret_hash, created_at, expires_at, rotated_from)
      VALUES (?, ?, ?, ?, ?, ?, ?)`),
    findSession: db.prepare(`SELECT s.id, s.tenant_id, s.user_id, s.created_at, s.expires_at, s.rotated_from
      FROM sessions s INNER JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.user_id
      WHERE s.secret_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.status = 'active'`),
    revokeSession: db.prepare("UPDATE sessions SET revoked_at = ? WHERE tenant_id = ? AND id = ? AND revoked_at IS NULL"),
    revokeUserSessions: db.prepare("UPDATE sessions SET revoked_at = ? WHERE tenant_id = ? AND user_id = ? AND revoked_at IS NULL"),
    audit: db.prepare(`INSERT INTO audit_events
      (id, tenant_id, actor_user_id, action, resource_type, resource_id, request_id, metadata_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    listAudit: db.prepare(`SELECT id, tenant_id, actor_user_id, action, resource_type, resource_id, request_id, metadata_json, created_at
      FROM audit_events WHERE tenant_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`)
  };

  let transactionActive = false;
  function transaction(fn) {
    if (typeof fn !== "function") throw new TypeError("transaction requires a synchronous function");
    if (transactionActive) throw new Error("Nested identity transactions are not supported");
    if (fn.constructor?.name === "AsyncFunction") {
      throw new TypeError("Identity transactions must be synchronous");
    }

    db.exec("BEGIN IMMEDIATE");
    transactionActive = true;
    try {
      const result = fn();
      if (result != null && (typeof result === "object" || typeof result === "function")
          && typeof result.then === "function") {
        throw new TypeError("Identity transactions must not return a Promise or thenable");
      }
      db.exec("COMMIT");
      return result;
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      throw error;
    } finally {
      transactionActive = false;
    }
  }

  return {
    createUser({ tenantId, id = crypto.randomUUID() }) {
      if (!tenantId) throw new TypeError("tenantId is required");
      const now = new Date().toISOString();
      statements.createUser.run(id, tenantId, now, now);
      return statements.getUser.get(tenantId, id);
    },
    getUser({ tenantId, userId }) {
      return statements.getUser.get(tenantId, userId) || null;
    },
    setUserStatus({ tenantId, userId, status, actorUserId = null, requestId = null, reason = null }) {
      if (!tenantId || !userId) throw new TypeError("tenantId and userId are required");
      if (!["active", "suspended", "disabled"].includes(status)) throw new TypeError("status must be active, suspended, or disabled");
      if (reason != null && typeof reason !== "string") throw new TypeError("reason must be a string");
      return transaction(() => {
        const previous = statements.getUser.get(tenantId, userId);
        if (!previous) return false;
        if (previous.status === status) return true;

        const now = new Date().toISOString();
        const changed = statements.updateUserStatus.run(status, now, tenantId, userId).changes === 1;
        if (!changed) return false;

        const revokedSessions = status !== "active"
          ? statements.revokeUserSessions.run(now, tenantId, userId).changes
          : 0;
        const metadata = jsonObject({
          previousStatus: previous.status,
          status,
          revokedSessions,
          ...(reason ? { reason } : {})
        });
        // The status transition, session revocation, and audit record commit or roll back together.
        statements.audit.run(
          crypto.randomUUID(), tenantId, actorUserId, "identity.user.status_changed",
          "user", userId, requestId, metadata, now
        );
        return true;
      });
    },
    createRole({ tenantId, name, id = crypto.randomUUID() }) {
      if (!tenantId || !name) throw new TypeError("tenantId and name are required");
      statements.createRole.run(id, tenantId, name, new Date().toISOString());
      return { id, tenantId, name };
    },
    assignRole({ tenantId, userId, roleId }) {
      statements.assignRole.run(tenantId, userId, roleId, new Date().toISOString());
      return { tenantId, userId, roleId };
    },
    listRoles({ tenantId, userId }) {
      // node:sqlite returns null-prototype row objects; expose stable plain objects.
      return statements.listRoles.all(tenantId, userId).map(row => ({ ...row }));
    },
    addCredential({ credentialId, tenantId, userId, publicKey, signCount = 0, transports = [], backupEligible = false, backupState = false }) {
      if (!credentialId || !tenantId || !userId || !publicKey) throw new TypeError("credentialId, tenantId, userId and publicKey are required");
      if (!Number.isSafeInteger(signCount) || signCount < 0) throw new TypeError("signCount must be a non-negative safe integer");
      if (!Array.isArray(transports) || transports.some(x => typeof x !== "string")) throw new TypeError("transports must be an array of strings");
      statements.addCredential.run(credentialId, tenantId, userId, publicKey, signCount, JSON.stringify(transports), backupEligible ? 1 : 0, backupState ? 1 : 0, new Date().toISOString());
      return statements.getCredential.get(tenantId, credentialId);
    },
    getCredential({ tenantId, credentialId }) {
      if (!tenantId || !credentialId) throw new TypeError("tenantId and credentialId are required");
      const row = statements.getCredential.get(tenantId, credentialId);
      return row ? { ...row, transports: JSON.parse(row.transports_json), backupEligible: Boolean(row.backup_eligible), backupState: Boolean(row.backup_state) } : null;
    },
    revokeCredential({ tenantId, userId, credentialId }) {
      return statements.revokeCredential.run(new Date().toISOString(), tenantId, userId, credentialId).changes === 1;
    },
    createSession({ tenantId, userId, expiresAt, rotatedFrom = null }) {
      if (!tenantId || !userId) throw new TypeError("tenantId and userId are required");
      const expiry = timestamp(expiresAt);
      if (Date.parse(expiry) <= Date.now()) throw new TypeError("expiresAt must be in the future");
      // Serialize the active-user check and session insert against status changes.
      const session = transaction(() => {
        if (!statements.activeUser.get(tenantId, userId)) {
          const error = new Error("Cannot create a session for a missing or inactive user");
          error.code = "IDENTITY_USER_INACTIVE";
          throw error;
        }
        const secret = crypto.randomBytes(32).toString("base64url");
        const id = crypto.randomUUID();
        const secretHash = crypto.createHash("sha256").update(secret, "utf8").digest("hex");
        statements.createSession.run(id, tenantId, userId, secretHash, new Date().toISOString(), expiry, rotatedFrom);
        return { id, tenantId, userId, expiresAt: expiry, secret };
      });
      // The raw secret is returned once and is never persisted.
      return session;
    },
    findSession(secret, now = new Date()) {
      if (typeof secret !== "string" || secret.length < 32) return null;
      const hash = crypto.createHash("sha256").update(secret, "utf8").digest("hex");
      return statements.findSession.get(hash, timestamp(now)) || null;
    },
    revokeSession({ tenantId, sessionId }) {
      return statements.revokeSession.run(new Date().toISOString(), tenantId, sessionId).changes === 1;
    },
    revokeUserSessions({ tenantId, userId }) {
      return statements.revokeUserSessions.run(new Date().toISOString(), tenantId, userId).changes;
    },
    appendAuditEvent({ tenantId, actorUserId = null, action, resourceType, resourceId = null, requestId = null, metadata = {} }) {
      if (!tenantId || !action || !resourceType) throw new TypeError("tenantId, action and resourceType are required");
      const event = {
        id: crypto.randomUUID(), tenantId, actorUserId, action, resourceType, resourceId,
        requestId, metadata: jsonObject(metadata), createdAt: new Date().toISOString()
      };
      statements.audit.run(event.id, tenantId, actorUserId, action, resourceType, resourceId, requestId, event.metadata, event.createdAt);
      return event;
    },
    listAuditEvents({ tenantId, limit = 100 }) {
      if (!tenantId) throw new TypeError("tenantId is required");
      const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 500));
      return statements.listAudit.all(tenantId, safeLimit).map(row => ({ ...row, metadata: JSON.parse(row.metadata_json) }));
    },
    transaction,
    close() { db.close(); }
  };
}

module.exports = { openIdentityStore };
