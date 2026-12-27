"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateAccess, policyDigest, validatePolicy } = require("./policy-engine");

const policy = {
  schemaVersion: 1,
  tenantId: "tenant-a",
  version: "2026-12-28.1",
  rules: [
    {
      id: "operator-read-assigned-agent",
      effect: "allow",
      subject: { roles: ["operator"] },
      resourceType: "agent",
      resourceId: "agent-7",
      action: "read",
      attributes: { environment: "production", mfa: true }
    },
    {
      id: "blocked-subject",
      effect: "deny",
      subject: { userIds: ["user-blocked"] },
      resourceType: "agent",
      resourceId: "agent-7",
      action: "read"
    }
  ]
};

function request(overrides = {}) {
  return {
    tenantId: "tenant-a",
    principal: { id: "user-1", status: "active", roles: ["operator"] },
    resource: { tenantId: "tenant-a", type: "agent", id: "agent-7" },
    action: "read",
    attributes: { environment: "production", mfa: true },
    ...overrides
  };
}

test("allows an exact tenant, role, resource, action and attribute match", () => {
  const result = evaluateAccess(policy, request());
  assert.equal(result.decision, "allow");
  assert.equal(result.reason, "explicit_allow");
  assert.deepEqual(result.matchedRuleIds, ["operator-read-assigned-agent"]);
  assert.match(result.policyHash, /^[a-f0-9]{64}$/);
});

test("denies by default when no allow rule matches", () => {
  const result = evaluateAccess(policy, request({ action: "delete" }));
  assert.equal(result.decision, "deny");
  assert.equal(result.reason, "no_matching_allow_rule");
});

test("explicit deny overrides an allow rule", () => {
  const result = evaluateAccess(policy, request({
    principal: { id: "user-blocked", status: "active", roles: ["operator"] }
  }));
  assert.equal(result.decision, "deny");
  assert.equal(result.reason, "explicit_deny");
  assert.deepEqual(result.matchedRuleIds, ["blocked-subject"]);
});

test("denies cross-tenant requests", () => {
  const result = evaluateAccess(policy, request({ tenantId: "tenant-b" }));
  assert.equal(result.decision, "deny");
  assert.equal(result.reason, "tenant_mismatch");
});

test("denies resources belonging to another tenant", () => {
  const result = evaluateAccess(policy, request({
    resource: { tenantId: "tenant-b", type: "agent", id: "agent-7" }
  }));
  assert.equal(result.decision, "deny");
  assert.equal(result.reason, "resource_tenant_mismatch");
});

test("denies suspended principals", () => {
  const result = evaluateAccess(policy, request({
    principal: { id: "user-1", status: "suspended", roles: ["operator"] }
  }));
  assert.equal(result.decision, "deny");
  assert.equal(result.reason, "principal_not_active_or_invalid");
});

test("ABAC conditions require exact context attributes", () => {
  const result = evaluateAccess(policy, request({
    attributes: { environment: "production", mfa: false }
  }));
  assert.equal(result.decision, "deny");
  assert.equal(result.reason, "no_matching_allow_rule");
});

test("does not accept wildcard resource IDs", () => {
  assert.throws(() => validatePolicy({
    ...policy,
    rules: [{ ...policy.rules[0], resourceId: "*" }]
  }), /Wildcard resource IDs are not supported/);
});

test("rejects duplicate rule identifiers and unsupported schema versions", () => {
  assert.throws(() => validatePolicy({
    ...policy,
    rules: [policy.rules[0], { ...policy.rules[0] }]
  }), /unique/);
  assert.throws(() => validatePolicy({ ...policy, schemaVersion: 2 }), /Unsupported/);
});

test("policy digest is independent of object key order", () => {
  const a = { schemaVersion: 1, tenantId: "tenant-a", version: "v1", rules: [] };
  const b = { rules: [], version: "v1", tenantId: "tenant-a", schemaVersion: 1 };
  assert.equal(policyDigest(a), policyDigest(b));
});

test("decision evidence excludes principal and request attributes", () => {
  const result = evaluateAccess(policy, request());
  assert.equal(Object.prototype.hasOwnProperty.call(result, "attributes"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(result, "secret"), false);
  assert.equal(result.subjectId, "user-1");
});
