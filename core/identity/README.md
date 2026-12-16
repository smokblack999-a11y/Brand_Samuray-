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

The repository does not implement WebAuthn ceremony verification, OAuth/OIDC, password authentication, authorization middleware, account recovery, tenant provisioning, or session rotation. A caller must generate cryptographically random session secrets with at least 256 bits of entropy and send only the raw secret to the client once.

Repository safety behavior:
- Credential lookup requires both `tenantId` and `credentialId`; do not add unscoped lookup helpers.
- Sessions are created only for active users and are not returned after a user is suspended or disabled.
- `transaction(fn)` accepts synchronous callbacks only. Nested calls use SQLite savepoints. Do not pass async functions or return Promises from the callback.
- Migrations are re-checked after acquiring the SQLite write lock, and databases with a schema version newer than this code are rejected.

## Security limitations

- SQLite triggers protect against ordinary application-level UPDATE/DELETE, not a privileged operator who can alter the database file or schema.
- The module does not provide encryption at rest. Use an appropriately protected filesystem and backup process.
- Audit metadata must be scrubbed by callers; never include bearer tokens, reporter secrets, private keys, or sensitive payloads.
- Tenant IDs are caller-supplied. This module does not authenticate or authorize the caller.
- The database file should be placed in a private data directory. File mode is set to 0600 where supported; the module does not change permissions of an existing parent directory.
- WAL mode creates companion files; protect the containing directory and include WAL-aware backup/restore procedures.

## Tests

Run from `core/`:

```sh
node --test identity/store.test.js
```

The tests have been authored but were not executed by the GitHub file-writing workflow. Runtime/CI verification remains pending.
