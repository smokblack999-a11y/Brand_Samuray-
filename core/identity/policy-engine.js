"use strict";

const crypto = require("node:crypto");

function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function requiredString(value, name) {
  if (typeof value !== "string" || value.length === 0 || value.trim() !== value) {
    throw new TypeError(name + " must be a non-empty trimmed string");
  }
  return value;
}

function canonicalize(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Policy contains a non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  if (!isRecord(value)) throw new TypeError("Policy must contain only JSON-compatible values");
  const keys = Object.keys(value).sort();
  return "{" + keys.map(key => JSON.stringify(key) + ":" + canonicalize(value[key])).join(",") + "}";
}

function policyDigest(policy) {
  return crypto.createHash("sha256").update(canonicalize(policy), "utf8").digest("hex");
}

function validateStringArray(value, name) {
  if (!Array.isArray(value) || value.length === 0) throw new TypeError(name + " must be a non-empty array");
  const seen = new Set();
  for (const item of value) {
    requiredString(item, name + " item");
    if (seen.has(item)) throw new TypeError(name + " must not contain duplicates");
    seen.add(item);
  }
}

function validatePolicy(policy) {
  if (!isRecord(policy)) throw new TypeError("policy must be an object");
  if (policy.schemaVersion !== 1) throw new TypeError("Unsupported policy schemaVersion");
  requiredString(policy.tenantId, "policy.tenantId");
  requiredString(policy.version, "policy.version");
  if (!Array.isArray(policy.rules)) throw new TypeError("policy.rules must be an array");

  const ids = new Set();
  for (const rule of policy.rules) {
    if (!isRecord(rule)) throw new TypeError("Each policy rule must be an object");
    requiredString(rule.id, "rule.id");
    if (ids.has(rule.id)) throw new TypeError("Policy rule IDs must be unique");
    ids.add(rule.id);
    if (rule.effect !== "allow" && rule.effect !== "deny") throw new TypeError("Rule effect must be allow or deny");
    if (!isRecord(rule.subject)) throw new TypeError("rule.subject must be an object");
    const hasUserIds = rule.subject.userIds !== undefined;
    const hasRoles = rule.subject.roles !== undefined;
    if (!hasUserIds && !hasRoles) throw new TypeError("Rule subject must specify userIds or roles");
    if (hasUserIds) validateStringArray(rule.subject.userIds, "rule.subject.userIds");
    if (hasRoles) validateStringArray(rule.subject.roles, "rule.subject.roles");
    requiredString(rule.resourceType, "rule.resourceType");
    requiredString(rule.resourceId, "rule.resourceId");
    if (rule.resourceId === "*") throw new TypeError("Wildcard resource IDs are not supported");
    requiredString(rule.action, "rule.action");
    if (rule.attributes !== undefined) {
      if (!isRecord(rule.attributes)) throw new TypeError("rule.attributes must be an object");
      for (const [key, value] of Object.entries(rule.attributes)) {
        requiredString(key, "rule.attributes key");
        if (value !== null && !["string", "number", "boolean"].includes(typeof value)) {
          throw new TypeError("Rule attribute values must be scalar");
        }
        if (typeof value === "number" && !Number.isFinite(value)) {
          throw new TypeError("Rule attribute numbers must be finite");
        }
      }
    }
  }
  return policy;
}

function deny(reason, policyVersion, digest, request) {
  return {
    decision: "deny",
    reason,
    policyVersion,
    policyHash: digest,
    tenantId: request?.tenantId || null,
    subjectId: request?.principal?.id || null,
    resourceType: request?.resource?.type || null,
    resourceId: request?.resource?.id || null,
    action: request?.action || null,
    matchedRuleIds: []
  };
}

function matchesRule(rule, request) {
  const principal = request.principal;
  const subjectMatch =
    (rule.subject.userIds && rule.subject.userIds.includes(principal.id)) ||
    (rule.subject.roles && rule.subject.roles.some(role => principal.roles.includes(role)));
  if (!subjectMatch || rule.resourceType !== request.resource.type ||
      rule.resourceId !== request.resource.id || rule.action !== request.action) return false;
  const requiredAttributes = rule.attributes || {};
  const actualAttributes = request.attributes || {};
  return Object.entries(requiredAttributes).every(([key, value]) =>
    Object.prototype.hasOwnProperty.call(actualAttributes, key) && actualAttributes[key] === value
  );
}

/**
 * Deterministic, deny-by-default policy evaluation.
 * The caller MUST construct principal from a verified authentication context.
 * This function is not an authenticator and does not establish trust in request fields.
 */
function evaluateAccess(policyInput, request) {
  const policy = validatePolicy(policyInput);
  const digest = policyDigest(policy);
  if (!isRecord(request) || !isRecord(request.principal) || !isRecord(request.resource)) {
    return deny("invalid_request_context", policy.version, digest, request);
  }
  if (!request.tenantId || request.tenantId !== policy.tenantId) {
    return deny("tenant_mismatch", policy.version, digest, request);
  }
  if (request.resource.tenantId !== undefined && request.resource.tenantId !== policy.tenantId) {
    return deny("resource_tenant_mismatch", policy.version, digest, request);
  }
  if (typeof request.principal.id !== "string" || !request.principal.id ||
      request.principal.status !== "active" || !Array.isArray(request.principal.roles) ||
      request.principal.roles.some(role => typeof role !== "string")) {
    return deny("principal_not_active_or_invalid", policy.version, digest, request);
  }
  if (typeof request.resource.type !== "string" || !request.resource.type ||
      typeof request.resource.id !== "string" || !request.resource.id ||
      typeof request.action !== "string" || !request.action) {
    return deny("invalid_resource_or_action", policy.version, digest, request);
  }
  if (request.attributes !== undefined && !isRecord(request.attributes)) {
    return deny("invalid_request_attributes", policy.version, digest, request);
  }

  const matched = policy.rules.filter(rule => matchesRule(rule, request));
  const denied = matched.filter(rule => rule.effect === "deny");
  const allowed = matched.filter(rule => rule.effect === "allow");
  const decision = denied.length ? "deny" : allowed.length ? "allow" : "deny";
  const reason = denied.length ? "explicit_deny" : allowed.length ? "explicit_allow" : "no_matching_allow_rule";

  return {
    decision,
    reason,
    policyVersion: policy.version,
    policyHash: digest,
    tenantId: request.tenantId,
    subjectId: request.principal.id,
    resourceType: request.resource.type,
    resourceId: request.resource.id,
    action: request.action,
    matchedRuleIds: (denied.length ? denied : allowed).map(rule => rule.id).sort()
  };
}

module.exports = { evaluateAccess, policyDigest, validatePolicy };
