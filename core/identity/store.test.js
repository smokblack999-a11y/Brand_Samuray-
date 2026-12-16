"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openIdentityStore } = require("./store");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-identity-"));
  const filename = path.join(dir, "identity.sqlite");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, filename };
}

test("creates users and enforces tenant-scoped role assignments", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());

  const user = store.createUser({ tenantId: "tenant-a" });
  const role = store.createRole({ tenantId: "tenant-a", name: "investigator" });
  store.assignRole({ tenantId: "tenant-a", userId: user.id, roleId: role.id });

  assert.equal(store.getUser({ tenantId: "tenant-a", userId: user.id }).id, user.id);
  assert.equal(store.getUser({ tenantId: "tenant-b", userId: user.id }), null);
  assert.deepEqual(store.listRoles({ tenantId: "tenant-a", userId: user.id }), [{ id: role.id, name: "investigator" }]);
  assert.throws(() => store.assignRole({ tenantId: "tenant-b", userId: user.id, roleId: role.id }));
});

test("stores session secret as a hash and supports expiry and revocation", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());
  const user = store.createUser({ tenantId: "tenant-a" });
  const secret = "s".repeat(64);
  const session = store.createSession({
    tenantId: "tenant-a",
    userId: user.id,
    secret,
    expiresAt: new Date(Date.now() + 60_000)
  });

  assert.equal(store.findSession(secret).id, session.id);
  assert.equal(store.findSession("wrong-secret"), null);
  assert.equal(store.revokeSession({ tenantId: "tenant-b", sessionId: session.id }), false);
  assert.equal(store.revokeSession({ tenantId: "tenant-a", sessionId: session.id }), true);
  assert.equal(store.findSession(secret), null);
});

test("stores and revokes WebAuthn public credentials with tenant-scoped lookup", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());
  const user = store.createUser({ tenantId: "tenant-a" });
  const createdCredential = store.addCredential({
    credentialId: "credential-1",
    tenantId: "tenant-a",
    userId: user.id,
    publicKey: "base64url-public-key",
    signCount: 0,
    transports: ["internal"],
    backupEligible: true
  });

  assert.equal(createdCredential.credential_id, "credential-1");
  assert.equal(createdCredential.tenant_id, "tenant-a");
  assert.equal(store.getCredential({ tenantId: "tenant-a", credentialId: "credential-1" }).user_id, user.id);
  assert.equal(store.getCredential({ tenantId: "tenant-b", credentialId: "credential-1" }), null);
  assert.deepEqual(store.getCredential({ tenantId: "tenant-a", credentialId: "credential-1" }).transports, ["internal"]);
  assert.equal(store.revokeCredential({ tenantId: "tenant-b", userId: user.id, credentialId: "credential-1" }), false);
  assert.equal(store.revokeCredential({ tenantId: "tenant-a", userId: user.id, credentialId: "credential-1" }), true);
  assert.equal(store.getCredential({ tenantId: "tenant-a", credentialId: "credential-1" }), null);
});

test("audit events are append-only through SQLite triggers", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());
  const event = store.appendAuditEvent({
    tenantId: "tenant-a",
    action: "identity.user.created",
    resourceType: "user",
    resourceId: "user-1",
    metadata: { source: "unit-test" }
  });
  assert.equal(store.listAuditEvents({ tenantId: "tenant-a" })[0].id, event.id);

  const { DatabaseSync } = require("node:sqlite");
  const raw = new DatabaseSync(filename);
  try {
    assert.throws(() => raw.prepare("UPDATE audit_events SET action = ? WHERE id = ?").run("tampered", event.id), /append-only/);
    assert.throws(() => raw.prepare("DELETE FROM audit_events WHERE id = ?").run(event.id), /append-only/);
  } finally {
    raw.close();
  }
});

test("migrations are idempotent across reopen", t => {
  const { filename } = fixture(t);
  const first = openIdentityStore({ filename });
  first.createUser({ tenantId: "tenant-a", id: "persistent-user" });
  first.close();

  const second = openIdentityStore({ filename });
  t.after(() => second.close());
  assert.equal(second.getUser({ tenantId: "tenant-a", userId: "persistent-user" }).id, "persistent-user");
  assert.equal(second.listAuditEvents({ tenantId: "tenant-a" }).length, 0);
});


test("suspended users cannot create or continue sessions", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());
  const user = store.createUser({ tenantId: "tenant-a" });
  const secret = "x".repeat(64);
  store.createSession({
    tenantId: "tenant-a",
    userId: user.id,
    secret,
    expiresAt: new Date(Date.now() + 60_000)
  });

  const { DatabaseSync } = require("node:sqlite");
  const raw = new DatabaseSync(filename);
  try {
    raw.prepare("UPDATE users SET status = 'suspended' WHERE tenant_id = ? AND id = ?").run("tenant-a", user.id);
  } finally {
    raw.close();
  }

  assert.equal(store.findSession(secret), null);
  assert.throws(() => store.createSession({
    tenantId: "tenant-a",
    userId: user.id,
    secret: "y".repeat(64),
    expiresAt: new Date(Date.now() + 60_000)
  }), /missing or inactive user/);
});

test("transactions support nested savepoints and reject asynchronous callbacks", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());

  store.transaction(() => {
    const user = store.createUser({ tenantId: "tenant-a" });
    assert.throws(() => store.transaction(() => {
      store.createRole({ tenantId: "tenant-a", name: "temporary" });
      throw new Error("rollback nested unit");
    }), /rollback nested unit/);
    assert.deepEqual(store.listRoles({ tenantId: "tenant-a", userId: user.id }), []);
  });

  assert.throws(() => store.transaction(async () => {}), /synchronous callbacks/);
  assert.throws(() => store.transaction(() => Promise.resolve()), /must not return a Promise/);
  assert.ok(store.createUser({ tenantId: "tenant-a" }).id);
});

test("rejects databases with a schema version newer than this code supports", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  store.close();

  const { DatabaseSync } = require("node:sqlite");
  const raw = new DatabaseSync(filename);
  try {
    raw.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)").run(999, new Date().toISOString());
  } finally {
    raw.close();
  }

  assert.throws(() => openIdentityStore({ filename }), /newer than this application supports/);
});
