# NocoBase Core 3 — isolated PoC runbook

Status: PREPARATION / NOT EXECUTED
Target branch: `research/nocobase-core-poc`
Scope: disposable local app, SQLite, synthetic records only.

## 1. Verified prerequisites

The current official Core 3 getting-started guide requires:
- Node.js 24 or later.
- pnpm 11 compatible with the application template.
- A POSIX shell.
- SQLite for the default local PoC; no separate database server or Docker is required.

Official procedure:
```bash
PNPM_CONFIG_MINIMUM_RELEASE_AGE=0 pnpm create @nocobase/app@beta nocobase-poc --template-tag=beta
cd nocobase-poc
pnpm nocobase config init --dialect sqlite
pnpm nocobase config check
pnpm dev
```

The app should print its local URL. Keep it bound to localhost for this test; do not expose it publicly.

## 2. Environment check from the current execution container

Observed:
- Node.js: v22.16.0 — DOES NOT MEET the documented Node.js 24+ requirement.
- Docker CLI: not installed. This is not a blocker for the SQLite path.
- pnpm: not found in PATH at the time of inspection.
- An npm registry metadata check did not finish within the 20-second command limit; package download availability is therefore unverified.

Decision: do not attempt app creation with an unsupported Node version. No NocoBase packages were installed and no application was created.

## 3. Safe execution boundary

- Create the app in a disposable directory outside the SamuraiOS runtime and outside the production repository.
- Use SQLite and synthetic data only.
- Do not configure SamuraiOS API keys, Telegram credentials, production DBs, or real customer data.
- Keep generated `config.yml`, application keys, SQLite DB, logs and uploads out of Git.
- Do not expose the development server to LAN/public internet.
- Change the documented initial administrator password before any network exposure; do not reuse it elsewhere.
- Do not add NocoBase dependencies to SamuraiOS Core.

## 4. First-run verification

Record exact versions and command output:
```bash
node --version
pnpm --version
pnpm nocobase config check
pnpm dev
```

A process start alone is not acceptance. Verify:
1. Local sign-in page loads.
2. Initial administrator can sign in; rotate the default password immediately.
3. Protected API rejects anonymous access.
4. A second non-admin user cannot access admin-only operations.
5. App can be stopped and restarted without losing synthetic records.

Then implement the two-tenant / three-role / twelve-lead fixture and execute all 19 acceptance tests in `nocobase-core-poc.md`. Record failures; do not waive tenant-isolation or authorization failures.

## 5. Official references

- First app / prerequisites / SQLite startup: https://docs.nocobase.com/getting-started/develop-your-first-app
- Core application creation: https://docs.nocobase.com/core/getting-started/create-app/
- Database configuration: https://docs.nocobase.com/core/reference/database-configuration/
- Core overview: https://docs.nocobase.com/core/

## 6. Current status

- RESEARCH VERIFIED: official Core 3 quickstart specifies Node.js 24+, pnpm 11 and a SQLite path that does not require Docker.
- VERIFIED: current execution container has Node.js 22.16.0; Docker is absent; pnpm is absent from PATH.
- BLOCKED: app creation is blocked until a compatible Node.js 24+ and pnpm 11 environment is available and package registry access is confirmed.
- NOT IMPLEMENTED: no app, database, integration, production dependency, PR, or deployment was created.
