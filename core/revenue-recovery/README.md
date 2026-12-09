# SAMURAI Revenue Recovery — deterministic audit engine

This shared engine validates pseudonymous lead records, parses bounded CSV input, measures first-response time against an agreed SLA, and compares outcomes by response group. It is deterministic, stateless, and makes no external API calls.

Use the auto-service adapter in `core/auto-service/` for the vertical-specific API and CLI.

No names, phone numbers, emails, license plates, VINs or message text are required. Missing response timestamps are not proof that no contact happened. Response-time association does not prove causation.
