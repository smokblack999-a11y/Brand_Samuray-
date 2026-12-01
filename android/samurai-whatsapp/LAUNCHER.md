# SAMURAI X10THINK Tactical Launcher

## Product role

An Android command dashboard for SAMURAI WhatsApp Hybrid and the wider SAMURAI toolchain. It is a companion launcher, not a replacement or modified WhatsApp client and can be selected as an optional Android Home app through system settings.

## Implemented in this slice

- Tactical red / black / steel dashboard with live local clock, Android version, battery and validated network connectivity indicator.
- Launch installed official WhatsApp and WhatsApp Business clients; show only installed/not-installed state.
- Quick chat handoff through the public wa.me URI using a user-entered international number.
- Open the existing WhatsApp Control Center, which contains Notification Archive, Media Vault, chat export import, Status Saver, Message Timeline, Contact Timeline, App Lock, Screenshot Protection, themes/fonts and WhatsApp per-app VPN block controls.
- Searchable app matrix based on Android launcher activities, with locally persisted favorites; only apps visible under the declared package-visibility query are listed.
- Declares the Android HOME intent so the user can select SAMURAI as the default Home app; it does not silently change the system default.
- Direct launch handoff to the separate SAMURAI OS Android app when installed.
- Honest module registry for Ghost Shield, WhatsApp Hybrid, AI Core, NEXUS, Revenue Center and Telegram Business, distinguishing available control surfaces from integrations not connected to this APK.

## Existing SAMURAI modules surfaced

- **CODE EXISTS / CONTROL CENTER:** Notification Archive, encrypted Media Vault, WhatsApp export importer/archive, Status Saver through user-selected folder access, Message Timeline, Contact Timeline, App Lock via Android biometric/device credential, Screenshot Protection via FLAG_SECURE, themes/fonts, and per-app WhatsApp VPN packet-drop control.
- **SEPARATE APP:** SamuraiOS app has its own camera/GPS/gallery and Telegram UI. Availability and backend reachability depend on installation and configuration.
- **NOT CONNECTED TO THIS APK:** AI Core (Samurai AI, Dual AI, Kill Critic, X10THINK), NEXUS CI/PR/recovery dashboard, and Revenue Recovery CRM. Launcher can hand off to the separate SamuraiOS app, but does not claim those integrations are available here.

## Explicit boundaries

- No WhatsApp private database access, hidden inbox scraping, read/online tracking, One Tick, hidden typing/recording state, or automatic messaging.
- Notification archive captures only content Android actually exposes in notifications; it cannot recover messages never surfaced to the listener.
- Status Saver reads only a folder the user explicitly selects through Android's Storage Access Framework.
- The per-app VPN feature drops WhatsApp traffic while active; it interrupts WhatsApp messaging/calls/backup and is not an OS-enforced always-on kill switch.
- App Matrix uses narrow launcher-intent package visibility, not QUERY_ALL_PACKAGES.
- No root, no cloud sync, no credentials collected by the launcher.

## Verification

- **CODE EXISTS:** tactical dashboard, package launch, quick-chat handoff, app matrix/search, local device telemetry and module registry.
- **PENDING:** CI build and emulator tests for the latest PR head.
- **NOT VERIFIED:** physical Samsung Galaxy A54 testing.
- **NOT IMPLEMENTED:** widgets/gesture engine, contact sync/CRM inbox, WhatsApp Business Platform API, AI Core/NEXUS/Revenue Recovery native panels, safe cloud sync.

## Build

Included in the :samurai-whatsapp Android application. App version bumped to 0.2.0 / versionCode 4. The existing MainActivity Control Center remains available and is not removed.