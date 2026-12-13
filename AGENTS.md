# JDLX Chat contributor notes

For work on ads, site verification or APK distribution, start with
[docs/advertising.md](docs/advertising.md). It records the active placements,
provider IDs, device evidence, test procedure and rollback options.

- This repository serves the JDLX Chat messenger. Keep changes separate from the storefront.
- The web app and Capacitor share React code. Keep Monetag on the website and Start.io in the Android APK. Test both paths when changing the shared ad manager.
- The web ad is an explicitly labelled link. Keep the real APK download and other chat actions independent of ads. Never put credentials, chat content, contacts, keys or user IDs in ad URLs, logs or documentation.
- Keep the Monetag verification meta tag in `index.html`. The PWA uses `public/sw.js` for chat, including push notifications. Replacing it with a provider verification worker breaks that integration.
- Use `npm run build` for the website. `npm run android:apk` also replaces official APK downloads and release metadata. Check the intended release scope before running it.
- Keep actual results separate from assumptions. An SDK initialization callback, site verification and a paid ad impression each describe different events.
- Monetag In-Page Push (zone `12481770`) may load only on the isolated public page `/sponsored.html` via `public/monetag-inpage.js`. Never paste its script into `index.html` or execute it in the React app document. The chat-list/About bottom slot may *frame* `/sponsored.html` when the build switch is on (the publisher directed direct-view placement on 13 Dec 2026); framing must disappear with the existing eligibility gates (conversation/call/dialog/wide/opt-out/server toggles). The Direct Link integration stays independent of this switch. Age, consent and content-safety checks in `docs/advertising.md` remain pending — verify the live switch state instead of assuming.
