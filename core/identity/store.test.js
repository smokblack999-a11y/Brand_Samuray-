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
  const session = store.createSession({
    tenantId: "tenant-a",
    userId: user.id,
    expiresAt: new Date(Date.now() + 60_000)
  });
  assert.equal(Buffer.from(session.secret, "base64url").length, 32);

  assert.equal(store.findSession(session.secret).id, session.id);
  assert.equal(store.findSession("wrong-secret"), null);

  const { DatabaseSync } = require("node:sqlite");
  const raw = new DatabaseSync(filename);
  try {
    const row = raw.prepare("SELECT secret_hash FROM sessions WHERE id = ?").get(session.id);
    assert.equal(row.secret_hash, require("node:crypto").createHash("sha256").update(session.secret).digest("hex"));
    assert.notEqual(row.secret_hash, session.secret);
  } finally {
    raw.close();
  }
  assert.equal(store.revokeSession({ tenantId: "tenant-b", sessionId: session.id }), false);
  assert.equal(store.revokeSession({ tenantId: "tenant-a", sessionId: session.id }), true);
  assert.equal(store.findSession(session.secret), null);
});

test("stores and revokes WebAuthn public credentials", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());
  const user = store.createUser({ tenantId: "tenant-a" });
  store.addCredential({
    credentialId: "credential-1",
    tenantId: "tenant-a",
    userId: user.id,
    publicKey: "base64url-public-key",
    signCount: 0,
    transports: ["internal"],
    backupEligible: true
  });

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


test("transactions reject async callbacks and nested transactions", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());

  assert.throws(
    () => store.transaction(async () => store.createUser({ tenantId: "tenant-a", id: "async-user" })),
    /synchronous/
  );
  assert.equal(store.getUser({ tenantId: "tenant-a", userId: "async-user" }), null);

  assert.throws(
    () => store.transaction(() => store.transaction(() => store.createUser({ tenantId: "tenant-a" }))),
    /Nested/
  );
  assert.equal(store.getUser({ tenantId: "tenant-a", userId: "missing" }), null);
});

test("transactions roll back all writes when callback throws", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());

  assert.throws(() => store.transaction(() => {
    store.createUser({ tenantId: "tenant-a", id: "rolled-back-user" });
    throw new Error("force rollback");
  }), /force rollback/);
  assert.equal(store.getUser({ tenantId: "tenant-a", userId: "rolled-back-user" }), null);
});


test("concurrent first opens apply the identity migration exactly once", async t => {
  const { filename } = fixture(t);
  const { spawn } = require("node:child_process");
  const storePath = path.join(__dirname, "store.js");
  const script = [
    "const { openIdentityStore } = require(" + JSON.stringify(storePath) + ");",
    "const store = openIdentityStore({ filename: process.argv[1] });",
    "store.close();"
  ].join("\n");

  function initializeInChild() {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["-e", script, filename], {
        stdio: ["ignore", "ignore", "pipe"]
      });
      let stderr = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", chunk => { stderr += chunk; });
      child.once("error", reject);
      child.once("close", code => {
        if (code === 0) resolve();
        else reject(new Error("identity initializer exited " + code + ": " + stderr));
      });
    });
  }

  await Promise.all([initializeInChild(), initializeInChild(), initializeInChild()]);

  const { DatabaseSync } = require("node:sqlite");
  const raw = new DatabaseSync(filename);
  try {
    const versions = raw.prepare("SELECT version FROM schema_migrations ORDER BY version")
      .all().map(row => row.version);
    assert.deepEqual(versions, [1]);
    const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
      .map(row => row.name);
    assert.ok(tables.includes("users"));
    assert.ok(tables.includes("sessions"));
  } finally {
    raw.close();
  }
});


test("owner-only directory protects SQLite database and sidecar files", t => {
  const { dir, filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());
  store.createUser({ tenantId: "tenant-a" });

  if (process.platform !== "win32") {
    assert.equal(fs.statSync(dir).mode & 0o077, 0);
    assert.equal(fs.statSync(filename).mode & 0o077, 0);
    for (const suffix of ["-wal", "-shm"]) {
      const sidecar = filename + suffix;
      if (fs.existsSync(sidecar)) assert.equal(fs.statSync(sidecar).mode & 0o077, 0);
    }
  }
});

test("rejects an identity database in a shared POSIX directory", t => {
  if (process.platform === "win32") {
    t.skip("POSIX directory modes are not available");
    return;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-identity-shared-"));
  const shared = path.join(root, "shared");
  fs.mkdirSync(shared, { mode: 0o700 });
  fs.chmodSync(shared, 0o755);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  assert.throws(
    () => openIdentityStore({ filename: path.join(shared, "identity.sqlite") }),
    /owner-only/
  );
});

test("inactive users cannot create sessions and suspension revokes existing sessions", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());
  const user = store.createUser({ tenantId: "tenant-a" });
  const session = store.createSession({
    tenantId: "tenant-a",
    userId: user.id,
    expiresAt: new Date(Date.now() + 60_000)
  });
  assert.equal(store.findSession(session.secret).id, session.id);

  assert.equal(store.setUserStatus({ tenantId: "tenant-a", userId: user.id, status: "suspended" }), true);
  assert.equal(store.findSession(session.secret), null);
  assert.throws(
    () => store.createSession({ tenantId: "tenant-a", userId: user.id, expiresAt: new Date(Date.now() + 60_000) }),
    error => error.code === "IDENTITY_USER_INACTIVE"
  );
});

test("disabled users cannot authenticate with an old session after reactivation", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());
  const user = store.createUser({ tenantId: "tenant-a" });
  const session = store.createSession({
    tenantId: "tenant-a",
    userId: user.id,
    expiresAt: new Date(Date.now() + 60_000)
  });

  assert.equal(store.setUserStatus({ tenantId: "tenant-a", userId: user.id, status: "disabled" }), true);
  assert.equal(store.findSession(session.secret), null);
  assert.equal(store.setUserStatus({ tenantId: "tenant-a", userId: user.id, status: "active" }), true);
  assert.equal(store.findSession(session.secret), null);
  assert.equal(store.createSession({ tenantId: "tenant-a", userId: user.id, expiresAt: new Date(Date.now() + 60_000) }).userId, user.id);
});

test("status change is tenant-scoped and rejects invalid status", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());
  const user = store.createUser({ tenantId: "tenant-a" });
  assert.equal(store.setUserStatus({ tenantId: "tenant-b", userId: user.id, status: "disabled" }), false);
  assert.equal(store.getUser({ tenantId: "tenant-a", userId: user.id }).status, "active");
  assert.throws(() => store.setUserStatus({ tenantId: "tenant-a", userId: user.id, status: "root" }), /status must be/);
});


test("suspended users cannot retrieve WebAuthn credentials for authentication", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());
  const user = store.createUser({ tenantId: "tenant-a" });
  store.addCredential({
    credentialId: "credential-suspend",
    tenantId: "tenant-a",
    userId: user.id,
    publicKey: "base64url-public-key"
  });

  assert.ok(store.getCredential({ tenantId: "tenant-a", credentialId: "credential-suspend" }));
  assert.equal(store.setUserStatus({ tenantId: "tenant-a", userId: user.id, status: "suspended" }), true);
  assert.equal(store.getCredential({ tenantId: "tenant-a", credentialId: "credential-suspend" }), null);
  assert.equal(store.setUserStatus({ tenantId: "tenant-a", userId: user.id, status: "active" }), true);
  assert.ok(store.getCredential({ tenantId: "tenant-a", credentialId: "credential-suspend" }));
});

test("status transition, session revocation, and audit event are atomic", t => {
  const { filename } = fixture(t);
  const store = openIdentityStore({ filename });
  t.after(() => store.close());
  const user = store.createUser({ tenantId: "tenant-a" });
  const session = store.createSession({
    tenantId: "tenant-a",
    userId: user.id,
    expiresAt: new Date(Date.now() + 60_000)
  });

  assert.throws(() => store.setUserStatus({
    tenantId: "tenant-a",
    userId: user.id,
    status: "disabled",
    actorUserId: "missing-actor",
    requestId: "req-atomicity-1"
  }));
  assert.equal(store.getUser({ tenantId: "tenant-a", userId: user.id }).status, "active");
  assert.equal(store.findSession(session.secret).id, session.id);
  assert.equal(store.listAuditEvents({ tenantId: "tenant-a" }).length, 0);

  assert.equal(store.setUserStatus({
    tenantId: "tenant-a",
    userId: user.id,
    status: "disabled",
    requestId: "req-atomicity-2",
    reason: "security review"
  }), true);
  const event = store.listAuditEvents({ tenantId: "tenant-a" })[0];
  assert.equal(event.action, "identity.user.status_changed");
  assert.equal(event.resource_id, user.id);
  assert.equal(event.request_id, "req-atomicity-2");
  assert.deepEqual(event.metadata, {
    previousStatus: "active",
    status: "disabled",
    revokedSessions: 1,
    reason: "security review"
  });
  assert.equal(store.findSession(session.secret), null);
});
