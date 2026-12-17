# Google sign-in for JDLX Chat

The web app and Android Custom Tab both start at the Chat backend. Use a **Web application** OAuth client for this flow. Google returns to the backend, which checks the signed state and sends the app a one-time code for an existing account. The Android deep link is handled by Chat after Google's callback.

## One-time setup

1. Select the project used by JDLX Chat in [Google Auth Platform](https://console.cloud.google.com/auth/overview). If prompted, complete [Branding and Audience](https://developers.google.com/workspace/guides/configure-oauth-consent). For a public app use External and add your test account while testing. Review any existing project branding before changing it, especially if other apps share the project.
2. In [Clients](https://console.cloud.google.com/auth/clients), create a Web application client for JDLX Chat or open its existing dedicated client. Under **Authorized redirect URIs**, add this exact value, without a trailing slash.

   `https://jdlx-chat-production.up.railway.app/google/callback`

3. Keep the downloaded JSON outside the repository. On Railway, open **JDLX-Chat → Variables**. Set `CHAT_GOOGLE_CLIENT_ID` and `CHAT_GOOGLE_CLIENT_SECRET` together from this client and `CHAT_GOOGLE_REDIRECT_URI` to the URL above. Apply the deployment and check readiness. A Chat admin panel environment override for the same key takes precedence over Railway.
4. Test **Continue with Google** in a private browser and in the APK. Confirm an existing account returns to the inbox, a new account reaches profile completion, and cancellation leaves password login usable. Check that signing in again after a restart works.

## Troubleshooting

- `invalid_client` indicates Google did not accept the client. Check that the ID and secret are current, belong together and contain no template placeholders.
- `redirect_uri_mismatch` means the [registered URI must exactly match the backend callback](https://developers.google.com/identity/protocols/oauth2/web-server#authorization-errors-redirect-uri-mismatch). The web login page and `jdlxchat://auth` are app return targets.
- The admin status checks local settings only. Confirm the full sign-in on Google before rollout. Never paste OAuth URLs, client secrets or downloaded JSON into chat, logs or tickets.
