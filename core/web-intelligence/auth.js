"use strict";

const crypto = require("node:crypto");
const { TENANT_ID } = require("./tenant-store");

const CLIENT_ID = /^[A-Za-z0-9_-]{1,32}$/;
const SECRET = /^[A-Za-z0-9_-]{32,128}$/;
const PERMISSIONS = new Set(["read", "write", "provider:search", "provider:extract"]);

function authError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function digest(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

const DUMMY_SECRET_DIGEST = digest("samurai-web-intelligence-invalid-client-dummy-secret");

function parseClients(raw) {
  if (raw == null || raw === "") return [];
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { throw authError("AUTH_CLIENT_CONFIG_INVALID", "Web Intelligence client configuration must be valid JSON"); }
  if (!Array.isArray(parsed) || parsed.length > 1000) {
    throw authError("AUTH_CLIENT_CONFIG_INVALID", "Web Intelligence clients must be an array of at most 1000 entries");
  }
  const ids = new Set();
  return parsed.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        typeof item.id !== "string" || !CLIENT_ID.test(item.id) ||
        typeof item.secret !== "string" || !SECRET.test(item.secret) ||
        typeof item.tenantId !== "string" || !TENANT_ID.test(item.tenantId) ||
        !Array.isArray(item.permissions) || item.permissions.length === 0 ||
        item.permissions.some(permission => !PERMISSIONS.has(permission))) {
      throw authError("AUTH_CLIENT_CONFIG_INVALID", "Each client requires a unique id, strong secret, valid tenantId and explicit permissions");
    }
    if (ids.has(item.id)) throw authError("AUTH_CLIENT_CONFIG_INVALID", "Client IDs must be unique");
    ids.add(item.id);
    return Object.freeze({
      id: item.id,
      secretDigest: digest(item.secret),
      tenantId: item.tenantId,
      permissions: Object.freeze([...new Set(item.permissions)])
    });
  });
}

function createWebIntelligenceAuthenticator({
  clientsJson,
  legacyApiKey = "",
  legacyTenantId = ""
} = {}) {
  const clients = parseClients(clientsJson);
  const byId = new Map(clients.map(client => [client.id, client]));
  const legacyEnabled = clients.length === 0 && typeof legacyApiKey === "string" &&
    legacyApiKey.length > 0 && typeof legacyTenantId === "string" && TENANT_ID.test(legacyTenantId);
  const legacyDigest = legacyEnabled ? digest(legacyApiKey) : null;
  const legacyPermissions = Object.freeze(["read", "write", "provider:search", "provider:extract"]);

  function authenticate(req, res, next) {
    if (byId.size === 0 && !legacyEnabled) {
      return res.status(503).json({ ok: false, error: { code: "AUTH_NOT_CONFIGURED", message: "Web Intelligence authentication is not configured" }, requestId: req.requestId || null });
    }
    const token = req.get("X-API-Key") || "";
    const match = /^sk_([A-Za-z0-9_-]{1,32})\.([A-Za-z0-9_-]{32,128})$/.exec(token);
    let identity = null;
    if (match) {
      const client = byId.get(match[1]);
      const candidate = digest(match[2]);
      // Always perform a fixed-length constant-time comparison for syntactically
      // valid client tokens, including unknown IDs, to reduce key-ID enumeration.
      const expected = client ? client.secretDigest : DUMMY_SECRET_DIGEST;
      const secretMatches = crypto.timingSafeEqual(expected, candidate);
      if (client && secretMatches) identity = client;
    } else if (legacyEnabled && token) {
      const candidate = digest(token);
      if (crypto.timingSafeEqual(legacyDigest, candidate)) {
        identity = { id: "legacy-single-tenant", tenantId: legacyTenantId, permissions: legacyPermissions };
      }
    }
    if (!identity) {
      return res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED", message: "Unauthorized" }, requestId: req.requestId || null });
    }
    req.auth = Object.freeze({
      clientId: identity.id,
      tenantId: identity.tenantId,
      permissions: identity.permissions
    });
    return next();
  }

  function authorize(auth, permission) {
    return Boolean(auth && Array.isArray(auth.permissions) && auth.permissions.includes(permission));
  }

  return Object.freeze({ authenticate, authorize, clientCount: byId.size + (legacyEnabled ? 1 : 0) });
}

module.exports = { createWebIntelligenceAuthenticator, parseClients, PERMISSIONS };
