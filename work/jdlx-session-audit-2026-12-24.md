# JDLX Chat session audit

24 December 2026 · Web, PWA aur Android · Local verification

**Haan, unexpected logout reproduce hua.** Sabse clear case mein ek device se sign out karne par doosra device bhi apni session kho deta hai. Doosri taraf, sign out karne ke baad pending refresh ka result account ko phir khol sakta hai. Kisi specific production incident ka cause confirm karne ke liye us waqt ka device aur server evidence chahiye.

## Results

| Priority | User ko kya dikhega | Evidence |
|---|---|---|
| High | Ek device se sign out karne par baaki devices bhi sign out | Do local sessions aur real backend routes |
| High | Sign out ke baad purana account phir open | Real frontend store, simulated network aur cookie |
| High | Chat khuli rahegi lekin requests fail hongi | Real frontend store aur API wrapper, simulated 401 responses |
| High | Internet break ke baad login dobara maanga ja sakta hai | Real backend, simulated refresh response loss aur elapsed time |
| Medium | Temporary proxy error par login screen | Simulated HTML 404, startup aur keepalive dono par |
| Medium | Android restart par purana session credential use ho sakta hai | Simulated native storage errors aur Java code review |
| Medium | PWA icon se login screen, direct chat link se wahi session restore | Simulated missing local session marker aur valid cookie |

## Evidence aur recommended fixes

### 1. Device logout ka scope

- Profile ka **Log out** local data removal ka warning dikhata hai. Server par ye poori ID ke sessions revoke karta hai. Local test mein doosre device ka session check aur refresh dono 401 hue. Backend mein ye deliberate global action hai, lekin confirmation mein global effect clear nahi hai.
- Security → Devices → current device → **Sign out** ka pehla request sirf selected session revoke karta hai. Doosra device tab bhi 200 tha. Current device ke liye frontend phir global logout call karta hai. Iske baad doosre device ka refresh 401 hua.
- **Fix** — Current-device revoke ke baad local cleanup karein. Global logout ko alag, clearly labelled action rakhein. Password change, account disable aur explicit all-device revocation ka behaviour preserve karein.
- Code · [Profile confirmation](../src/pages/ChatConversation.jsx#L15419) · [Device action](../src/pages/ChatConversation.jsx#L2346) · [Logout request](../src/store/useChatStore.js#L2456) · [Backend scope](../backend/chat_routes.py#L2616)

### 2. Sign out ke baad session restore

- Reconnect screen par **Confirm Sign Out** ne local state clear ki. Pehle se pending refresh ka successful response aaya to frontend phir signed in ho gaya. Bootstrap se pehle aur logout ke baad memory token dono baar empty tha, isliye current comparison ne change detect nahi kiya.
- Alag test mein offline manual logout ke waqt server request fail hui. Valid cookie bachi hone ki simulation mein baad mein chat kholne par account restore hua. Real browser mein ye cookie aur server session ke valid rehne par depend karta hai.
- **Fix** — Har logout aur new login par session generation badlein. Purane requests ko state ya native storage update karne se rokein. Explicit logout ko reload ke across yaad rakhein, server revocation pending ho to targeted retry karein aur new login ko us retry se protect karein. [OWASP session management guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) bhi server par session invalidate karne ko kehti hai.
- Code · [Reconnect sign out](../src/App.jsx#L677) · [Refresh result](../src/utils/apiFetch.js#L239) · [Restore](../src/store/useChatStore.js#L2075) · [Logout](../src/store/useChatStore.js#L2456)

### 3. Session reject hone par UI aur API state alag

- Signed-in request par 401 aur refresh par bhi 401 simulate kiya. API memory token aur local marker clear hue. Expiry event count zero tha aur app store mein user signed in raha. Dobara hydrate karne par bhi stale state bani rahi.
- Refresh failure account ID ko clear karta hai. Uske baad account-change check jaldi return kar deta hai aur expiry handler tak execution nahi pahunchti. Isse user ko chat khuli dikh sakti hai, phir reload par login maanga ja sakta hai. Test mein server access milne ka evidence nahi mila.
- **Fix** — Same session ka confirmed rejection ek baar handle karein. Agar naya account ya nayi session aa chuki hai to use preserve karein. Existing source-pattern test ke saath real store aur event ka regression test add karein.
- Code · [Credential cleanup](../src/utils/apiFetch.js#L301) · [Early return](../src/utils/apiFetch.js#L623) · [Store guard](../src/store/useChatStore.js#L2019) · [Existing test](../tests/sessionReconnectRetry.test.mjs#L30)

### 4. Refresh successful hone ke baad response kho jana

- Server ne refresh credential rotate kiya. Client ko response na milne ka case simulate kiya. Turant retry 200 tha. Alag test mein rotation ke 61 seconds baad purana credential bhejne par us device ki session family revoke hui. Purane aur naye dono credentials ka refresh 401 tha.
- Ye scenario us samay relevant hai jab server change commit kar chuka ho. Sirf internet band hone se ye result nahi aata. 60-second rule server ki intentional replay protection hai.
- **Fix** — Lost-response recovery aur reliable credential save ko improve karein. Replay protection preserve karein. [RFC 9700 §4.14.2](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14.2) rotation ke baad legitimate client ko bhi dobara sign in karna padne ka trade-off explain karta hai.
- Code · [Grace window](../backend/chat_routes.py#L1308) · [Revocation](../backend/chat_routes.py#L2329) · [Commit aur response](../backend/chat_routes.py#L2380)

### 5. Temporary refresh route error ko final auth rejection maana jaata hai

- Refresh endpoint par temporary HTML 404 simulate kiya. Startup par session marker clear hua aur reconnect pending false tha. Keepalive par expiry event bhi fire hua.
- 400, 401, 403 aur 404 ka decision sirf HTTP status se hota hai. Backend disabled ya missing account ke liye bhi 404 deta hai. Dono responses ko alag handle karna zaroori hai.
- **Fix** — Verified API error code se final rejection pehchanein. Unexpected proxy response mein protected data access rok kar bounded reconnect dikhayein. Confirmed expiry, revocation aur origin denial enforce karein.
- Code · [Status classification](../src/utils/authSessionHelpers.js#L79) · [Refresh handling](../src/utils/apiFetch.js#L282) · [Account check](../backend/chat_routes.py#L2286)

### 6. Android refresh save failure

- Simulated secure-storage read failure par session marker preserve hua aur credential ke bina request nahi gayi. Ye sahi behaviour hai.
- Save dono baar fail karne par bhi refresh success maana gaya aur mock storage mein purana credential reh gaya. Next launch par simulated server rejection ne login maanga. Java plugin ke save path mein disk commit ka result ignore hota hai. Actual device par failure frequency unknown hai.
- **Fix** — Save result ko Java se JS tak verify karein. Failed persistence ko recoverable state dein. Native quick reply aur app refresh dono mein storage failure test karein.
- Code · [JS save](../src/utils/apiFetch.js#L122) · [Result handling](../src/utils/apiFetch.js#L329) · [Android save](../android/app/src/main/java/in/jdlxmobile/chat/CallBridgePlugin.java#L523) · [Quick reply](../android/app/src/main/java/in/jdlxmobile/chat/ChatReplyReceiver.java#L89)

### 7. PWA startup mein local marker missing

- Installed PWA ka start path `/` hai. Local marker absent hone par root se zero refresh requests gayi. Wahi simulated valid cookie ke saath `/chat` se session restore hui. Ye apparent logout hai. Actual marker loss ka reason is audit mein establish nahi hua.
- **Fix** — Explicit logout ke liye reliable guard lagane ke baad startup routes par consistent recovery policy rakhein. First-time visitors ko unnecessary reconnect loop mein na daalein.
- Code · [PWA start](../public/manifest.json#L41) · [Session hint](../src/utils/authSessionHelpers.js#L129) · [Bootstrap](../src/utils/apiFetch.js#L418)

## Kya sahi kaam kar raha hai

- Existing session marker ke saath offline, HTTP 429 aur 503 simulations mein marker preserve hua aur reconnect pending tha.
- Code defaults mein access token 24 hours aur refresh lifetime 90 days hai. Active app mein 12 hours ke baad keepalive eligible hota hai. Access token expire hone par valid refresh se sign-in continue ho sakta hai. Admin-configured live values verify nahi ki gayi. [Server settings](../backend/chat_routes.py#L349) · [Keepalive](../src/utils/apiFetch.js#L364)
- Password change, admin revocation aur intentional device sign-out expected security events hain. Automatic cleanup aur manual logout mein local data removal alag hai. [Logout cleanup](../src/store/useChatStore.js#L2448)

## Test scope

18 existing frontend checks aur 17 backend tests pass hue. Backend par 4 additional local scenarios se observed behaviour confirm hua. Frontend mein real store aur fetch wrapper ko simulated HTTP, storage aur Android bridge responses ke saath run kiya. Backend ke liye throwaway SQLite databases aur test accounts use kiye. Extra scenarios temporary audit checks the. Existing tests ka pass hona upar ke edge cases resolve hone ka proof nahi hai.

Production logs, live accounts, real Android hardware aur installed PWA par actual incidents verify nahi kiye. Incident ko correlate karne ke liye device type, app version, approximate time, recent logout action aur network transition useful honge. Credentials, cookies aur chat content ki zaroorat nahi hai.

Is audit mein app code, backend configuration aur deployment change nahi kiye gaye.
