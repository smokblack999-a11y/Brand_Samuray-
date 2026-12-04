# NocoBase Core 3 — isolated SAMURAI evaluation

Status: RESEARCH / NOT IMPLEMENTED
Branch: research/nocobase-core-poc
Base: feat/x10thinc-hamylion-v3 @ e7a1756d09b8a1392dd05a3b320cafeb8adeaf8b

## Decision

Evaluate NocoBase Core 3 as an optional business-operations/CRM sidecar. Do not replace SamuraiOS Core, do not port Telegram/Android/agent execution, and do not share production databases during the proof of concept.

The current SamuraiOS Core is an Express application with an existing lead store, lead scoring, Telegram integration, Dual AI and Kill Critic. NocoBase Core 3 is a separate application foundation with its own runtime, package/plugin model, authentication, authorization, data layer, UI and workflow capabilities. Treat it as a separate service behind a narrow HTTP API until measured otherwise.

## Candidate capabilities

- Authentication and sessions: candidate for staff-facing CRM sign-in.
- Authorization and data scopes: candidate for role/action/record restrictions; every custom API still needs explicit server-side enforcement.
- Data models and migrations: candidate for customer, lead, task and activity records.
- Workflow and approvals: candidate for lead assignment, escalation, discount/exception approval and follow-up scheduling.
- Files and notifications: candidate only after licensing, storage ACL and data-retention checks.
- Agents: not accepted as an autonomous execution engine until tool permissions, owner scope, approval gates and auditability are demonstrated.

## Known caveats from official NocoBase 3 documentation

- Core is not just prompt files: the application runtime and packages remain dependencies.
- NocoBase 3 application source is maintained in the customer repository; upgrades must be reconciled and tested.
- Default templates include authentication, users and authorization plugins, but the application must still define business permissions and enforce them in each endpoint.
- Users and roles do not automatically provide a complete organizational/department model.
- The NocoBase 2/3 feature mapping currently lists audit logs as not available yet in Core 3. Do not treat workflow history as a complete security audit trail.
- The plugin inventory distinguishes built-in/open-source plugins from commercial repository plugins. Verify each required package's license before adoption; file usage may be license-dependent.

## PoC scope (synthetic data only)

Create a disposable NocoBase Core 3 app outside the production SamuraiOS runtime and use synthetic records:
- 2 tenants (Tenant A and Tenant B)
- 3 roles: owner/admin, sales manager, sales agent
- 12 leads, each assigned to one tenant and one owner
- 1 approval workflow: discount above a configurable threshold requires manager approval
- 1 follow-up workflow: overdue lead creates a task/notification
- 1 file attached to a synthetic lead

No real customer records, Telegram credentials, production API keys, or production database connections.

## Acceptance tests

### Authorization and isolation — release blocker
1. Anonymous request to protected API returns 401.
2. Authenticated user without action permission receives 403.
3. Sales agent can read/update only assigned leads.
4. Agent cannot access another agent's record by changing an ID.
5. Tenant A user cannot enumerate, read, update, export or attach files to Tenant B records.
6. Hidden UI controls are not counted as security; direct API calls must be denied.
7. Disabled/revoked user sessions stop working.
8. API keys can be scoped, rotated and revoked without leaking in logs.

### Workflow integrity
9. Discount below threshold follows the allowed path.
10. Discount above threshold cannot be committed before approval.
11. Rejected approval leaves the lead/order unchanged.
12. Duplicate/retried workflow triggers do not create duplicate side effects.
13. Failed workflow execution is visible and can be retried safely.

### Data and operations
14. Schema migrations work on a clean database and on an existing populated database.
15. Backup and restore preserve relations, files and permissions.
16. File access checks enforce record/tenant scope; direct object URLs cannot bypass authorization.
17. Export endpoints respect the same record and field scopes.
18. Load test: 10 concurrent users, 100 synthetic leads, 1,000 read requests; record p50/p95 latency, errors and memory.
19. Record exact versions, dependency tree, licenses and upgrade path.

## Integration boundary if PoC passes

- Keep SamuraiOS Core authoritative for Telegram, Android device operations, agent execution, Dual AI and Kill Critic.
- NocoBase may own a separate CRM/operations database and staff UI.
- Exchange data through authenticated, versioned HTTP APIs and idempotency keys.
- No direct shared-database writes.
- No agent receives a broader permission set than its owning human/service identity.
- High-impact actions (refunds, outbound bulk messages, customer deletion, pricing/discount exceptions) require explicit approval and immutable evidence outside NocoBase until a trustworthy audit mechanism is verified.
- Define a one-way export and rollback procedure before any production pilot.

## Go / no-go criteria

GO only if:
- all authorization and tenant-isolation tests pass, including direct API and file/export paths;
- required plugins are usable under an acceptable license and can be self-hosted without mandatory paid SaaS;
- the upgrade and backup/restore path is documented and repeatable;
- integration requires no production schema coupling;
- measured delivery time and maintenance burden beat implementing the same narrow CRM functions in SamuraiOS Core.

NO-GO if any cross-tenant read/write is possible, a required feature is commercial beyond the approved budget, audit evidence is insufficient for the intended risk, or the sidecar adds more operational complexity than it removes.

## Current status

- CODE EXISTS: SamuraiOS Core has its own Express API, lead storage/scoring and Telegram/AI modules.
- RESEARCH VERIFIED: NocoBase Core 3 documents authentication, authorization, data scopes, data/migrations, workflows and plugin architecture.
- BLOCKED: no NocoBase instance has been installed or run in this repository/environment; no PoC tests have been executed.
- NOT IMPLEMENTED: no NocoBase dependency, code, production data connection, merge or deployment has been added.
