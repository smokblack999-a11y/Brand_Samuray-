# SAMURAI Identity Foundation

Status: isolated foundation prototype. Not connected to Core routes; not production-ready.

## Runtime

Requires Node.js >= 22.13.0 and the built-in `node:sqlite` module. The main Core package still declares Node >=20 because this module is not loaded by the server. Do not enable it in an environment until the actual Node runtime and SQLite support have been verified.

## Local use

```js
const { openIdentityStore } = require("./store");

const identity = openIdentityStore({
  filename: process.env.SAMURAI_IDENTITY_DB_PATH
});

// use identity.createUser(...), identity.createSession(...), etc.
// close during graceful shutdown:
identity.close();
```

The filename is mandatory. There is deliberately no default path and no server route.

## Current schema

- tenant-scoped users and roles;
- user-role assignments with composite tenant foreign keys;
- WebAuthn credential public keys and authenticator metadata;
- opaque sessions with SHA-256 hashes of high-entropy secrets;
- append-only application audit events protected by SQLite update/delete triggers.

The repository does not implement WebAuthn ceremony verification, OAuth/OIDC, password authentication, authorization middleware, account recovery, tenant provisioning, or session rotation. `setUserStatus()` atomically revokes all existing sessions when a user is suspended or disabled; `findSession()` independently requires the linked user to remain active. This is a storage primitive, not an authorization endpoint: callers must authorize status changes before invoking it. The repository generates a 256-bit session secret with the Node.js CSPRNG and returns the raw value once from `createSession`; callers must deliver it only over a protected channel and must never log or persist the raw value.

## Security limitations

- SQLite triggers protect against ordinary application-level UPDATE/DELETE, not a privileged operator who can alter the database file or schema.
- The module does not provide encryption at rest. Use an appropriately protected filesystem and backup process.
- Audit metadata must be scrubbed by callers; never include bearer tokens, reporter secrets, private keys, or sensitive payloads.
- Tenant IDs are caller-supplied. This module does not authenticate or authorize the caller. A trusted service must derive tenant context from an authenticated principal, never from an untrusted request field.
- Credential lookup requires both tenant ID and credential ID; this is a repository-level isolation check, not a substitute for authorization middleware.
- Transactions are synchronous only. Async callbacks and nested transactions are rejected; callers must not return Promises from transaction callbacks.
- The database must live in an owner-only directory. On POSIX, the repository rejects a parent directory with group/other permissions instead of changing permissions on an existing shared directory.
- The database file is set to 0600; WAL/SHM sidecars are protected by the same 0700-or-stricter directory. Backups must be WAL-aware and restore-tested.

## Tests

Run from `core/`:

```sh
node --test identity/store.test.js
```

Run with Node.js >=22.13.0. The latest verified Identity P0 CI run (GitHub Actions run 49394693381) passed 10/10 tests. Coverage includes tenant-scoped credential lookup, CSPRNG session-secret generation/hash-at-rest, synchronous transaction rollback, async/nested transaction rejection, concurrent first-open migration, and POSIX database/sidecar directory permissions. This CI result does not verify the actual production runtime, deployment filesystem, backup/restore, or Core integration.
