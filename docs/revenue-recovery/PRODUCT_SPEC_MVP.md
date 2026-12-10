# SAMURAI Revenue Recovery — MVP Product Specification

Status: PROPOSAL / NOT IMPLEMENTED
Branch: feat/samurai-revenue-recovery-mvp-v1
Baseline inspected: main at 6da96e2375542103019911ada7d290160f4b07b4
Budget guardrail: initial implementation and pilot tooling must stay within the user's stated 50,000 KZT cap; no paid services or API usage without explicit approval.

## 1. Product thesis

SAMURAI Revenue Recovery is a Telegram-first lead operations and revenue attribution tool for small service businesses in Kazakhstan, initially auto-service and detailing shops.

It does not sell "AI replies". It sells operational recovery:
- capture every eligible inbound inquiry;
- expose unanswered and stalled leads;
- make the next action obvious to the owner or manager;
- track contact, appointment, visit, sale and collected amount;
- report revenue that can be evidenced as recovered.

The first product is a human-supervised workflow. Autonomous outbound messaging is off by default and is not part of the first pilot.

## 2. Ideal first customer

A single-location auto-service, tire shop, car wash or detailing business that:
- receives customer inquiries through Telegram Business;
- has one to five people answering messages;
- loses inquiries due to slow or inconsistent follow-up;
- can confirm appointments and sales in a simple daily workflow;
- agrees to provide a baseline and outcome data for a 30-day pilot.

Do not target enterprise chains or promise full CRM replacement in V1.

## 3. V1 workflow

1. Capture an incoming Telegram Business message.
2. Persist the event and lead before acknowledging the webhook.
3. Deduplicate by business connection + chat + message ID.
4. Classify the inquiry with deterministic rules; AI enrichment is optional and must not block persistence.
5. Show the lead in a small owner dashboard / protected API.
6. Track state transitions:
   NEW -> IN_PROGRESS -> CONTACTED -> APPOINTMENT_BOOKED -> VISITED -> WON
   Alternate terminal states: LOST, INVALID, DUPLICATE.
7. Flag leads exceeding a configurable response SLA.
8. Recommend a next action and draft a message; require human approval to send.
9. Let the owner record outcome and collected revenue.
10. Produce a daily/weekly report with traceable lead IDs and evidence.

## 4. V1 product surface

Required:
- Telegram Business webhook ingestion.
- Lead list with status, source, score, age and last activity.
- Lead detail / timeline.
- One-click status update and outcome entry.
- SLA queue: unanswered / overdue / follow-up due.
- Revenue ledger linked to lead ID.
- Daily summary: new, overdue, contacted, booked, won, lost, collected amount.
- Export CSV/JSON.
- Owner-controlled settings and audit log.

Not in V1:
- Instagram scraping or unofficial integrations.
- Broad web crawling.
- Automatic website form filling.
- Full CRM replacement.
- Payment processing.
- Automated discounts or price negotiation.
- Autonomous bulk outbound messages.
- Claims of AI-generated incremental revenue without a counterfactual or evidence.

## 5. Measurement and proof

Every metric must be reproducible from stored events.

Core metrics:
- First response time = first human/business reply timestamp - inbound timestamp.
- SLA breach rate = eligible leads first responded after SLA / eligible leads.
- Contact rate = leads with CONTACTED or later / eligible leads.
- Booking rate = APPOINTMENT_BOOKED or later / eligible leads.
- Win rate = WON / eligible leads.
- Collected revenue = sum of owner-confirmed collected amounts for WON leads.
- Recovered revenue = collected amount from a lead that was demonstrably overdue/unanswered before SAMURAI intervention and subsequently converted, with timestamps and owner confirmation.

Do not label all sales after installation as "recovered". Separate:
A. observed sales after deployment;
B. overdue leads subsequently converted;
C. incremental lift versus baseline/control, only when a valid comparison exists.

## 6. Commercial test

Pricing is a hypothesis, not validated market evidence:
- 30-day paid pilot: test 100,000–150,000 KZT.
- After successful pilot: test 60,000–100,000 KZT/month.
- Setup fee only if onboarding requires meaningful custom work.

Pilot acceptance requires:
- at least one business using it on real incoming inquiries;
- owner-confirmed outcomes for a meaningful share of leads;
- measured response-time and follow-up improvement;
- at least one verified recovery case OR clear evidence that the workflow is not yet valuable;
- no unresolved critical data-loss or security defect.

Do not forecast MRR until at least 3 paying customers renew.

## 7. Privacy, safety and control

- Human approval remains default for outbound messages.
- Do not send sensitive payment, vehicle, identity or customer data to an LLM unless necessary and explicitly configured.
- Minimize stored personal data; define retention and deletion behavior before production.
- Tenant/business isolation is mandatory before serving multiple businesses.
- Keep immutable audit events for status changes, outbound approvals and revenue confirmations.
- Never infer payment collected from a chat message alone.
- No secrets in GitHub, logs, analytics or exported reports.

## 8. AccName / GUI Intelligence role

AccName is a supporting adapter, not the product's main value proposition.

Use it later to interpret accessible labels, form fields and controls in customer web panels. Do not make browser automation a V1 dependency. Prefer official APIs and webhooks where available.

## 9. Go / no-go gates

Gate 0 — engineering integrity:
- webhook event durably persisted before 2xx acknowledgement;
- duplicate delivery idempotent;
- process restart does not lose accepted events;
- failure/retry states observable;
- tests cover concurrent and duplicate delivery.

Gate 1 — single-business pilot:
- real Telegram Business connection;
- real owner and staff workflow;
- baseline and weekly outcome review;
- explicit human approval for outbound contact.

Gate 2 — commercial proof:
- at least one paid pilot;
- owner-verified revenue records;
- clear willingness to renew at a tested price.

Gate 3 — scale:
- 3+ paying customers with renewals;
- tenant isolation, backups, retention, monitoring and onboarding documented.

## 10. Explicit non-claims

This specification does not establish that:
- the product is production-ready;
- current lead scoring is accurate;
- revenue recovery is proven;
- multi-tenant security exists;
- the proposed prices are market-validated;
- AccName provides full W3C 1.2 or native Android accessibility compliance.
