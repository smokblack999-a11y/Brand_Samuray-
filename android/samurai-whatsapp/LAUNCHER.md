# SAMURAI WhatsApp Launcher

Native Android command surface for the SAMURAI WhatsApp companion.

## What it does

- Launches the installed official WhatsApp client (com.whatsapp).
- Launches the installed official WhatsApp Business client (com.whatsapp.w4b).
- Shows install presence only; it does not infer online state, unread counts, delivery or read status.
- Opens a WhatsApp chat by international phone number through the public https://wa.me/ link flow.
- Opens the existing SAMURAI companion Control Center.

## Security and product boundary

This is a companion launcher, not a WhatsApp replacement or modified client. It does not access WhatsApp's private database, scrape chats, collect credentials, send messages automatically, or bypass privacy settings. Chat launch is handed to Android and the official WhatsApp/link handler.

The number entered for a quick chat is passed to the external wa.me URI. No SAMURAI server, analytics or cloud sync is involved.

## Current implementation status

- **CODE EXISTS:** launcher activity, official app launch actions, package-presence status, quick-chat handoff and Control Center navigation.
- **NOT VERIFIED:** Android build and emulator tests for this launcher commit; CI must run on its pull request.
- **NOT VERIFIED:** physical-device behavior on Samsung Galaxy A54.
- **NOT IMPLEMENTED:** contact import/sync, CRM pipeline, inbox aggregation, WhatsApp Business Platform API, automatic messaging and notification-derived customer scoring.

## Build

Included in the existing :samurai-whatsapp Android application. The launcher activity is the app's Android entry point; the previous Control Center remains available from the launcher.