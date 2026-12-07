# SAMURAI X10 Launcher ↔ Core Engine Integration

## Architecture

The native Android HOME launcher remains an independent module (:samurai-launcher, package com.samurai.launcher). The X10 Core runtime runs inside the SAMURAI OS Core Node.js service. The launcher connects to that service over HTTPS; it does not embed or pretend to host the engine on Android.

X10HomeActivity shows the Core chip from an actual authenticated GET /api/x10/engine/health request. The animated NEURAL FIELD background is a separate visual effect and is never used as a backend health signal.

## Connection and credentials

- Base endpoint must be HTTPS and contain no path, query, fragment, or user-info.
- Authentication uses the Core's existing X-API-Key header (CORE_API_KEY).
- Endpoint and key are stored separately from the older browser automation engine credentials.
- The Core API key is encrypted with AES-256-GCM using a key held in Android Keystore.
- Redirects are disabled; connect/read timeouts and a 1 MiB response limit are enforced.
- The Android app never logs the API key.

## API contract

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /api/x10/engine/health | Runtime, planner, allowlisted tools, persistence status |
| GET | /api/x10/tasks?limit=50 | Task queue |
| POST | /api/x10/tasks | Create a queued task with a goal |
| POST | /api/x10/tasks/{id}/run | Explicitly run a queued task |
| GET | /api/x10/tasks/{id} | Task detail |
| POST | /api/x10/tasks/{id}/resume | Resume a task only when the engine state allows it |

The launcher V1 currently uses health, list, create, and run. Task creation does not run the task. Running requires a separate confirmation in the UI.

## Current runtime limits

- The default offline planner supports only a health/status inspection intent.
- The only registered default tool is core.health, read-only.
- Optional local Ollama planning is server-side and loopback-only; the launcher does not call Ollama directly.
- Unknown goals are blocked by the planner/tool allowlist.
- No arbitrary shell, file writes, payments, messaging, app-control, or unattended external actions are exposed.
- API routes require the Core API key and have an in-memory per-IP rate limit (10 requests / 60 seconds by default).

## Visual and functional launcher

- X10 HUD: clock/date, battery, selected profile, and real Core connectivity.
- Theme Studio: 10 palette families × Normal/Deep (20 presets), profiles, wallpaper dimmer.
- Command Center: Android system panels and power-save status.
- Icon Forge: local icon frame styles.
- X10 Command: deterministic offline app launch/search.
- App Matrix: installed app discovery, search, launch, persistent favorites.
- Engine Control: Core connection, live health, task creation, queue, explicit read-only run.
- Web Automation Engine remains a separate optional integration; it is not conflated with the bounded X10 Core runtime.

## Verification boundary

CI build, unit tests, emulator screen launch, and artifact checks are separate from physical Samsung Galaxy A54 validation. A reachable production HTTPS Core endpoint and a valid API key are required for a live connection test. Neither is assumed by the source code or CI.