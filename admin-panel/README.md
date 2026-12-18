# JDLX CHAT ADMIN PANEL

Standalone administration app for JDLX Chat. This is the **only** admin
panel — the chat app itself no longer contains an `/admin` page, and the
old localhost-only duplicate has been removed.

Everything here talks to the same production backend admin APIs the chat
app used (`/api/chat/admin/...` on the Railway backend), with the same
admin username/password sign-in. No chat-app code is imported.

## Local development

```bash
npm install
npm run dev        # http://localhost:5179
```

## Production build

```bash
npm run build      # outputs dist/
```

## Deploy on Vercel (separate project)

1. Vercel Dashboard → **Add New → Project** → import this repository
2. Set **Root Directory** to `admin-panel`
3. Framework preset: **Vite** (auto-detected), build command `npm run build`
4. Deploy. Open the project URL on mobile → browser menu →
   **Add to Home screen / Install app** to install it as a PWA

Optional: set `VITE_CHAT_API_BASE_URL` at build time only if the backend
URL ever changes. By default the panel uses the production backend.

The mobile layout collapses the sidebar into a top tab bar; on desktop
the full sidebar is shown. All sections are identical to the previous
in-app panel: Dashboard, Chats, Users, Calls, Reports, Contacts,
Security, Broadcast, Support, Flow Health, Services, Staff, System
and Settings.
