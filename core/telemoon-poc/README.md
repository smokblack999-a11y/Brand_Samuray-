# SAMURAI Telemoon MCP POC

Status: isolated prototype scaffold. It is not wired into the Core server and has not yet been tested against the live Telemoon service.

## Scope

- Connect to the fixed Telemoon Streamable HTTP endpoint.
- Perform MCP initialize, initialized notification, tools/list and read-only tools/call.
- Restrict callable tool names to Telemoon's published read-only analytics set.
- Keep the credential out of source control and logs.
- Do not send messages, mutate Telegram channels, write to CRM, or access customer data.

## Credential setup

Telemoon documents account sign-in and an account key. For command-line MCP clients, the key is supplied in a request header. The exact header name/value must be copied from the current Telemoon account/client instructions; this scaffold deliberately does not guess the header name.

Set these environment variables in a local, untracked environment:

- TELEMOON_MCP_AUTH_HEADER
- TELEMOON_MCP_AUTH_VALUE

Never commit the key, paste it into issue comments, or include it in test fixtures. The client permits the official endpoint only: https://mcp.telemoon.app/mcp.

## Local verification

From core/:

    node --test telemoon-poc/client.test.js

The tests use a mocked transport. They validate protocol sequencing and the read-only tool allowlist; they do not prove live Telemoon connectivity.\n\n## Live handshake probe\n\nAfter obtaining the exact header name and key from the Telemoon account, set them locally (do not commit them) and run:\n\n    TELEMOON_MCP_AUTH_HEADER='exact-header-name' TELEMOON_MCP_AUTH_VALUE='local-key' node telemoon-poc/probe.js\n\nThe probe prints the negotiated protocol, server identity and tool schemas. It never prints the configured credential. A successful result proves only handshake and tool discovery, not that market queries return useful data.

## First live probe

After supplying the exact account header and key locally, use a small script or MCP-capable client to:

1. Initialize and capture the server's negotiated protocol version.
2. Call tools/list; compare the returned names with the published Telemoon tool catalogue.
3. Search only for automotive terms relevant to Kazakhstan (Russian and Kazakh variants).
4. Save source URLs, retrieval time, query, returned counters and time windows.
5. Mark missing/ambiguous metrics as PARTIAL, not as zero.
6. Manually label relevance before calculating the acceptance rate.

Do not automatically crawl every category or fetch full post histories. Respect Telemoon's current terms, quotas and retention requirements.

## Evidence record

Each result should preserve:

- source: telemoon
- source_url
- retrieved_at (UTC ISO timestamp)
- query
- tool_name
- channel_id / public channel URL when returned
- metric_name, metric_value, metric_window
- raw_response_sha256
- validation_status: VERIFIED, PARTIAL, FAILED, NOT_TESTED
- reviewer_label: relevant, irrelevant, uncertain

A metric without a time window must not be compared against a metric with a different or unknown window.

## Acceptance gates

- MCP handshake succeeds with the live service.
- tools/list returns a parseable catalogue.
- At least 20 unique candidate channels are collected across the agreed automotive queries.
- At least 70% are judged relevant in a manual sample.
- Every displayed metric has a source URL and retrieval timestamp.
- No credentials appear in logs, commits or artifacts.
- No CRM write or outbound messaging occurs.

Failure to meet a gate means the POC remains PARTIAL or FAILED; it does not justify enabling a production dependency.
