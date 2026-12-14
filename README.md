# JDLX Chat — Standalone Official Messenger

Private, secure end-to-end encrypted messaging application. Standalone frontend and service stack, completely separated from the JDLX Storefront.

## ✨ Features
* **Zero-Knowledge End-to-End Encryption (E2EE v2):** ECDH P-256 key exchange, HKDF derivation, AES-256-GCM authenticated payload encryption.
* **Instant Messaging & Real-Time Sync:** Powered by Supabase Realtime channels with optimistic UI and delivery status ticks.
* **Luxury UI & UX:**
  * WhatsApp-style anchored floating message action menu & quick emoji reaction pills
  * Telegram / iMessage metallic wave shimmer skeleton loader & micro progress line
  * Dynamic Island & iOS notch safe headers with responsive zero-jitter viewport docking
* **Rich Media Support:** High-resolution photo sharing, voice notes with interactive 26-bar waveform scrubbers & 1x/1.5x/2x speed controls, documents, and videos.
* **Android Native App:** Capacitor-powered native Android app project included with push notification support.
* **Progressive Web App (PWA):** Offline capability, modern app manifest, maskable adaptive icons, and instant service worker caching.

## Advertising

The website uses an optional **Monetag Direct Link**. The Android APK uses
**Start.io**. They have separate integrations and share the server switches.
Read [Advertising setup, diagnosis and rollback](docs/advertising.md) before
changing placements, verification, app IDs, ad settings or release files.

Monetag **In-Page Push** (zone `12481770`) is integrated but **disabled by
default**: its script may only load on the isolated public page
`/sponsored.html`, never in the app shell, chats or sign-in screens, and only
when the independent build switch `MONETAG_INPAGE_PUSH_ENABLED=1` is set in
Vercel and the page has been redeployed. See the advertising guide for the
age, consent and content-safety checklist that must pass before enabling it.

## 🚀 Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Development Server
```bash
npm run dev
```

### 3. Production Build
```bash
npm run build
```

### 4. Build Android APK

For a local debug APK, run `npm run android:apk:debug`. The APK is in
`android/app/build/outputs/apk/debug/app-debug.apk`.

For a new release, update the version in `android/app/build.gradle` and
`BUNDLED_APK_FALLBACK` in `src/utils/apkUpdateHelper.js`. Edit the release
notes and update policy in `public/downloads/apk-release.json` as needed.
With `android/keystore.properties` configured, run

```bash
npm run android:apk
```

The script checks the signed APK's package and version against Gradle, then
publishes the APK before its metadata to the frontend, backend and built site.
It generates the version, size, SHA-256 and release time. Commit the APK and
JSON together. The website build rejects a download whose package, version,
size or SHA-256 differs from the JSON.

### 5. Run tests

`npm test` runs the frontend utility and APK publishing checks. Pull requests
also run the production web build and the Python backend test suite.

## 🌐 API & Backend Connection
* Default backend: `https://jdlx-chat-production.up.railway.app/api` (configurable via `VITE_CHAT_API_BASE_URL` in `.env`).
* Standalone backend files & Dockerfile available under `backend/`.

### Protecting panel environment overrides

Before deploying with existing overrides, provision **`APP_VAULT_KEY`** in
the backend secret manager. Generate at least 32 random bytes, encode them
as base64 or hex, and supply the same value to the migration job and every
worker. Keep it separate from `JWT_SECRET`, the database, backups and frontend
variables. Retain a recovery copy in the secret manager.

The first startup encrypts the existing `admin_env_overrides.env_value` and
`previous_value` fields and the owner-only `runtime_env.local.json` cache.
The migration also runs on an up-to-date schema. Stop older workers before
the migration because they cannot read the new format. Verify the masked
panel list and restart a worker before resuming edits.

An installation without overrides can start without a vault key. Saving
an override then returns HTTP 503. Existing overrides require the original
key to start. If verification fails, restore the original key and retry.
Changing the key alone will not re-encrypt existing data.

This protection covers panel overrides. If the service uses the separate
automatic JWT fallback, its `.jwt_secret` file and `jwt_fallback_secret`
database entry are outside this migration. To avoid creating a fallback,
configure a stable `JWT_SECRET` in the backend secret manager too.

Earlier backups may still contain plaintext. Review their retention and
access, and rotate credentials if an old copy may have been exposed.

### Admin settings across Gunicorn workers

Workers sharing the same temporary directory see runtime environment overrides
and maintenance changes on their next request. The notification files are
empty. Each worker loads values from the database. Removing an override
restores that worker's hosting value. Keys marked **restart** take effect
after restarting the backend.

Separate containers with independent temporary directories rely on the
database refresh interval of 60 seconds for runtime overrides and 15 seconds
for maintenance. These intervals also cover a missed notification.

## 📞 Voice & Video Calls (TURN relay)
Calls use WebRTC and connect device-to-device whenever the network allows it. Two
phones on mobile data sit behind carrier-grade NAT, where that direct path does
not exist — without a TURN relay the call shows "active", the timer runs, and
both sides stay silent. Direct calls still bypass the relay.

* Relay server: `deploy/turn/` — self-hosted coturn plus a step-by-step runbook.
* Backend variables: `TURN_URLS` + `TURN_SECRET` (short-lived credentials minted
  per call), `TURN_USERNAME`/`TURN_CREDENTIAL` for a static provider, or
  `ICE_SERVERS_JSON` for a complete list. `TURN_TTL` sets the credential
  lifetime (default 3600s).
* The client fetches `/api/chat/ice-servers` on every call, so changing the relay
  needs no frontend rebuild or APK update.
