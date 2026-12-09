# SAMURAI FREE AI — local-only mode

This mode is intentionally separate from the configurable paid-provider Dual AI route.

## Contract

- Both Model A and Model B are pinned to the `ollama` provider.
- The Ollama endpoint must be HTTP loopback (`127.0.0.1`, `localhost`, or `::1`).
- Remote Ollama endpoints are rejected by the Free AI policy.
- The loopback policy is revalidated for every model request, not only at session creation.
- HTTP redirects are disabled for Free AI status and inference requests.
- Both selected model names must appear in Ollama's local `/api/tags` response.
- No OpenAI or Anthropic credentials are read or used by the Free AI session-creation or inference path.
- The existing Core `X-API-Key` protects both Free AI endpoints.
- The existing Dual AI rate limiter is reused.

## Endpoints

- `GET /api/free-ai/status` — reports whether local Ollama is reachable and lists installed models.
- `POST /api/free-ai/session` — creates a persisted Dual AI session with both agents pinned to installed local Ollama models.

Example request:

```json
{
  "task": "Review this implementation for correctness.",
  "modelA": "qwen2.5:3b",
  "modelB": "llama3.2:3b"
}
```

The example model names are illustrative; the API accepts only models actually returned by the local Ollama instance.

## Limitations

- Free AI is unavailable until Ollama is installed, running, and has at least one model.
- If both roles use the same model, the critic is not an independent model family; it is a second pass by the same model.
- Local inference speed and model quality depend on the host's RAM, CPU/GPU, and model size.
- A local-only endpoint does not imply that the broader configurable Dual AI route is local-only. Use `/api/free-ai/session` or the FREE LOCAL AI UI action when a no-paid-provider guarantee is required.

## Verification

Run `npm test` from `core/`. Free AI policy and provider tests inject fake local Ollama responses; they do not require a running Ollama service and do not make external network calls.
