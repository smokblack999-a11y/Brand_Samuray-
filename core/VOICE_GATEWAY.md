# SAMURAI Voice Gateway (LiveKit)

This is an optional server-to-server gateway mounted inside the existing SamuraiOS Core.

## Configuration

Set these variables on the Core server only:

- `LIVEKIT_URL`: LiveKit Cloud websocket URL, beginning with `wss://`.
- `LIVEKIT_API_KEY`: LiveKit project API key.
- `LIVEKIT_API_SECRET`: LiveKit project API secret. Never expose it to browsers, mobile apps, logs, or Git.
- `LIVEKIT_TOKEN_TTL_SECONDS`: requested token lifetime; the gateway clamps it to 60–900 seconds (default 300).

The existing `CORE_API_KEY` protects token issuance. Keep it server-side and call the gateway only from a trusted backend. Do not put it in a mobile app or browser bundle.

## Endpoints

### POST /api/voice/token

Headers: `X-API-Key: <CORE_API_KEY>`

JSON body:

```json
{
  "identity": "customer-42",
  "roomName": "order_42"
}
```

Returns the LiveKit websocket URL, a room-scoped JWT, and its expiry. The JWT grants room join, publish, subscribe, and data publishing for the requested room only.

Use opaque identifiers only: LiveKit records participant identities and room names in logs/traces, so do not put names, phone numbers, email addresses, or other PII in them. The current MVP validates identifier syntax but does not establish that the caller owns the order or room. Enforce order/customer authorization in the trusted calling service before requesting a token. Do not expose this endpoint directly to untrusted clients.

### POST /api/voice/webhook

Configure this HTTPS URL in LiveKit Cloud. The handler accepts `application/webhook+json`, verifies the HS256 signature, issuer, expiry, and SHA-256 digest of the exact raw request body, then acknowledges a valid event.

The current handler validates and logs event type/room only. It does not yet persist room lifecycle events, reconcile orders, or implement retry/idempotency storage.

## Security and operational boundaries

- LiveKit credentials remain server-side.
- Token lifetime is short and capped at 15 minutes.
- Webhook body verification uses the raw request bytes.
- No LiveKit server is installed on Android or Termux.
- No LiveKit Cloud project, DNS, HTTPS endpoint, credentials, or end-to-end call has been provisioned or verified by this code change.
- Configure HTTPS and a stable public Core URL before registering the webhook.
