# SAMURAI Telegram Monitor V1

## Scope
- Existing Android application: package com.samuraios.app.
- Target device: Samsung Galaxy A54 / Android 17.
- One explicitly selected private chat; new messages only; on-device storage.
- No cloud sync, message forwarding, or background export.

## Implemented slice
The Android notification listener is opt-in and captures text exposed by Telegram notifications for one selected conversation title. It writes records into an app-private SQLite database. The JSON payload is encrypted with AES-256-GCM using a non-exportable Android Keystore key. The database stores only a SHA-256 chat key, event ID, timestamp and encrypted payload.

The user must open Monitor setup, enter the exact private-chat title shown in Telegram notifications, grant Android notification access in system Settings, and explicitly enable monitoring.

The listener does not capture other chats, read Telegram's private app database, or bypass Telegram session visibility.

## Hybrid transport status
The existing Core contains a GramJS user MTProto client in core/telegram.js. It already exposes dialog/message retrieval functions. This is an existing third-party MTProto implementation, not TDLib. The Core now has a GramJS NewMessage listener for one numeric private-chat ID. It reuses the existing Core MTProto client/session; it does not create a second session when that existing session is already authorized. The session remains a normal Telegram active session and is not hidden. Incoming private messages and media are encrypted with AES-256-GCM and stored under the configured local DATA_DIR. Core Monitor API routes require the API key and reject non-loopback network clients.

This is not TDLib: GramJS is a third-party MTProto implementation already present in the project. The Android setup screen now accepts the local Core API key (encrypted in Android Keystore-backed preferences) and a numeric private-chat ID. It calls only http://localhost:8787. The inbox displays Android notification records and Core MTProto events; media can be opened through a temporary app-private cache file. The Core API rejects non-loopback clients. The app cache preview file is plaintext while present and should be cleared by the OS or removed after viewing. TDLib is a future alternative, not a current dependency.

## Known limitations
- Notification capture only sees content exposed by Android notifications.
- Telegram notification privacy settings can hide message text.
- Media binaries are not extracted by the notification listener.
- Matching by displayed chat title is not a cryptographic chat identity and can be ambiguous. A later MTProto/TDLib selection flow must bind the chat to a numeric chat ID and replace title-only filtering.
- Android may delay or suppress listener delivery under power-management policies.

## Security
- Notification access is sensitive and must be granted by the device owner.
- The listener is non-exported.
- No Telegram login code, password, API hash, or MTProto session is stored by this Android module.
- Local records are encrypted at rest using Android Keystore AES-GCM.
- Do not log message bodies or media content.
- Do not add remote endpoints or cloud storage to this module.

## Verification gate
Required before V1 completion:
- Android Gradle build passes.
- Tests cover encryption round-trip, wrong-key/decryption failure, deduplication, chat filter, stop switch and empty notification handling.
- Manual device test confirms one selected chat is captured, other chats are ignored, and no notification access means no capture.
- MTProto/TDLib bridge is not complete until new-message updates and media files are downloaded and transferred into app-private storage without exposing the session or content to a public network.
