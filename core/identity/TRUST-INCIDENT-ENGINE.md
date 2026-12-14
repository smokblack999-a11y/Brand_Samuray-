# SAMURAI Trust & Incident Engine — Product and Technical Blueprint

Status: design only; not implemented; not production-ready.
Branch: feat/samurai-identity-x10-v1
Date: 2026-12-14

## 1. Purpose

Define a bounded Trust & Incident module for SAMURAI Core, borrowing general workflow patterns visible in public NAVEX EthicsPoint documentation without copying proprietary product content or claiming feature parity.

The module is intended to receive, triage, investigate, resolve and report internal business incidents. It must remain separate from the existing sales-lead pipeline.

Potential incident classes:
- workplace conduct, policy or ethics concern;
- customer complaint and service-quality incident;
- safety, privacy or security event;
- suspected fraud or process violation.

Do not mix regulated/high-risk whistleblowing use cases into a generic customer CRM without a separate legal, privacy and operational review.

## 2. Product workflow

1. Intake: authenticated or anonymous submission; structured category, narrative, time range, location and optional evidence.
2. Receipt: issue a random high-entropy case reference and a separate reporter secret. Store only a verifier/hash of the secret. Never use sequential case IDs as access credentials.
3. Triage: classify severity, urgency, conflicts of interest, jurisdiction and required response deadline.
4. Assignment: route to an authorized case owner; enforce separation of duties and conflict checks.
5. Investigation: tasks, notes, evidence references, questions and status transitions.
6. Reporter follow-up: a restricted mailbox keyed by the case reference plus secret; disclose only safe, approved updates.
7. Resolution: outcome category, rationale, approvals, corrective actions and closure reason.
8. Oversight: aggregate metrics and exportable audit reports with sensitive fields minimized.

No automatic accusation, disciplinary decision or adverse action may be made solely by an AI model.

## 3. Roles and access control

Minimum roles:
- Reporter: create a report and read only its permitted follow-up messages.
- Intake officer: view and triage assigned intake items; identity visibility is separately controlled.
- Investigator: access assigned cases and permitted evidence.
- Case manager: assign work, approve status changes and close cases.
- Compliance administrator: configure taxonomies, policies and retention; no default unrestricted access to every case.
- Auditor: read audit metadata and approved case records; cannot alter case content.
- Platform operator: manage service availability; no default access to report narrative or evidence.

Authorization must be checked on every request using tenant + case + action + role + assignment + sensitivity. A UI-hidden button is not an authorization control.

## 4. Data boundaries and conceptual schema

Separate tables/aggregates:
- tenants
- users
- roles and role_assignments
- cases
- reporter_access_credentials
- case_assignments
- investigation_tasks
- case_messages
- evidence_objects
- evidence_access_events
- case_status_events
- audit_events
- retention_policies
- legal_holds

Every tenant-owned row must carry tenant_id and use composite constraints/indexes where appropriate. Case IDs are opaque random identifiers. Reporter identity data, if collected, must be stored separately from case narrative and exposed only under an explicit policy.

Evidence objects should be stored outside the relational database. Record content hash, byte size, media type, uploader/actor, received timestamp, storage key, malware-scan status, access history, retention state and export history. A content hash detects changes relative to a known digest; it does not independently prove who handled the evidence or establish legal chain of custody.

## 5. Audit and integrity model

- Append an audit event for every sensitive read, create, update, assignment, export, download, permission change and status transition.
- Include actor/service identity, tenant, case, action, timestamp, request ID, reason and minimal before/after metadata.
- Never put raw passwords, bearer tokens, reporter secrets, full evidence payloads or unnecessary personal data in logs.
- Do not expose a generic update endpoint that can rewrite prior audit events.
- Use transactionally coupled event writes for case state changes.
- Periodically produce signed audit checkpoints and independent backups; test restore.
- Restrict database file access and operational shell access.
- Document that privileged host administrators may still alter local files; do not describe SQLite storage as immutable or tamper-proof.

## 6. Privacy, safety and governance controls

Before real-world use:
- define lawful basis, purpose limitation, notice, retention and deletion rules for each jurisdiction;
- decide whether anonymous intake is truly anonymous or merely confidential;
- minimize metadata that could identify anonymous reporters;
- support conflict-of-interest reassignment and independent escalation;
- define emergency escalation and out-of-scope reports;
- restrict sensitive allegations and special-category data;
- implement data export, correction, deletion/retention exceptions and legal holds;
- define human review and appeal routes;
- publish a clear prohibition on retaliation as policy, not as a software guarantee.

Anonymous follow-up credentials must be recoverable only by the reporter. Lost credentials should not be recoverable by ordinary administrators.

## 7. AI boundaries

Permitted, assistive functions:
- suggest a category and urgency with confidence and rationale;
- summarize a case for an authorized investigator;
- identify missing information or inconsistent dates;
- draft neutral follow-up questions;
- detect duplicate reports using privacy-preserving signals where justified.

Required controls:
- AI output is marked as a suggestion;
- human approval is required for assignment, findings, closure and any adverse action;
- model access is tenant- and case-scoped;
- sensitive content is not sent to external models unless explicitly configured and disclosed;
- prompts and outputs are not treated as authoritative evidence;
- log model/version and human approval metadata without duplicating sensitive narratives.

## 8. Security acceptance tests

- Cross-tenant reads and writes are denied.
- Reporter A cannot access Reporter B's case or mailbox.
- A case owner cannot access an unassigned restricted case.
- An investigator with a conflict cannot remain assigned.
- Revoked reporter credentials cannot access follow-up.
- Case reference alone does not grant access.
- Invalid, expired and replayed authentication credentials are rejected.
- Unauthorized evidence download/export is denied and audited.
- Evidence hash mismatch is detected.
- Prior audit events cannot be updated through application APIs.
- Concurrent status updates preserve a valid event history.
- Retention and legal-hold behavior is tested.
- AI cannot independently assign guilt, close a case or trigger disciplinary action.

## 9. Delivery sequence

P0 — prerequisites:
- finish Identity threat model, origin/RP ID and tenant model;
- define legal/privacy scope and first target use case;
- decide local evidence storage and backup strategy.

P1 — safe foundation:
- SQLite migrations and repository tests;
- tenant/user/role model;
- append-only application audit events;
- authorization policy tests;
- no public endpoints.

P2 — restricted MVP:
- authenticated internal incident intake;
- case lifecycle and assignment;
- evidence metadata and controlled download;
- human-approved status changes.

P3 — reporter channel:
- anonymous/confidential mode only after privacy threat model;
- one-time reporter secret and restricted follow-up mailbox;
- abuse controls and retention enforcement.

P4 — AI assist:
- optional categorization/summarization behind explicit configuration;
- human approval and audit trail.

P5 — external pilot:
- threat model review, penetration testing, backup/restore test, privacy review, incident response runbook and explicit deployment approval.

## 10. Commercial position

Do not market this as a NAVEX replacement or as compliant whistleblowing software at the design stage.

A lower-risk initial commercial wedge is a service-business incident and complaint workflow: customer complaint intake, service recovery, evidence/photo attachments, assignment, resolution SLA and owner dashboard. This is closer to existing SAMURAI lead/revenue workflows and avoids prematurely promising enterprise whistleblowing compliance.

Potential revenue hypotheses require customer interviews and a paid pilot; no demand, pricing or conversion rate is verified by this document.

## 11. Current implementation status

- CODE EXISTS: Telegram WebApp HMAC validation, shared API-key middleware, Telegram webhook secret, JSON lead storage.
- CODE EXISTS: isolated SQLite identity repository prototype with tenant-scoped users/roles, WebAuthn credential metadata, hashed session secrets, and append-only application audit triggers. Tests are authored but not executed.
- NOT IMPLEMENTED: first-party identity flows, WebAuthn ceremony verification, OAuth/OIDC, authorization middleware, incident/case module, evidence custody workflow, reporter mailbox, production-grade tamper-evident audit.
- BLOCKED: production rollout until origin/RP ID, tenant boundaries, privacy scope, storage/backups and deployment exposure are specified and tested.
- VERIFIED: this document is a design artifact committed to the isolated feature branch only. It is not executable functionality.


## Public reference material

- NAVEX EthicsPoint Incident Management overview: https://help.navexglobal.com/epim/Overview/overview.htm
- NAVEX EthicsPoint feature availability by subscription: https://help.navexglobal.eu/epim/SubscriptionFeatures/Intake%20and%20Incident%20Management%20Features.htm
- NAVEX EthicsPoint user/admin FAQs: https://help.navexglobal.com/epim/FAQs/use_frequentlyAskedQuestions.htm
- W3C WebAuthn Level 3 Recommendation: https://www.w3.org/TR/webauthn-3/
- OAuth 2.0 Security Best Current Practice (RFC 9700): https://www.rfc-editor.org/rfc/rfc9700
- OAuth 2.0 for Browser-Based Applications (RFC 10017): https://www.rfc-editor.org/rfc/rfc10017
- NIST SP 800-63-4: https://pages.nist.gov/800-63-4/
