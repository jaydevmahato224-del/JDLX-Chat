// JDLX Chat Standalone Service Worker
// __BUILD_ID__ is replaced with a unique value on every production build, so a
// deploy automatically invalidates the old app shell instead of serving stale JS.
const CACHE_NAME = 'jdlx-chat-cache-v25-__BUILD_ID__';
const CHAT_SHELL_ASSETS = [
  /* __CHAT_SHELL_ASSETS__ */
];
const OPTIONAL_ASSETS = [
  '/manifest.json',
  '/favicon.ico',
  '/logo192.png',
  '/logo512.png',
  '/maskable-192.png',
  '/maskable-512.png',
  '/apple-touch-icon.png',
];

function validBundle(path, response) {
  if (response?.status !== 200) return false;
  const type = response.headers.get('Content-Type')?.split(';')[0].trim() || '';
  return path.endsWith('.css') ? /^text\/css$/i.test(type) : /^(text|application)\/(java|ecma)script$/i.test(type);
}

async function installShell() {
  const cache = await caches.open(CACHE_NAME);
  // Keep the previous worker active if a deployment changes mid-install.
  // An SPA rewrite can return index.html with status 200 for missing JS.
  const html = await fetch('/index.html', { cache: 'no-store' });
  if (!html.ok || !/^text\/html\b/i.test(html.headers.get('Content-Type'))) {
    throw new Error('Chat shell unavailable');
  }
  const documentText = await html.clone().text();
  const entry = CHAT_SHELL_ASSETS.find(path => path.startsWith('/assets/index-') && path.endsWith('.js'));
  if (entry && !documentText.includes(entry)) throw new Error('Chat shell version changed');
  await Promise.all(CHAT_SHELL_ASSETS.map(async path => {
    const response = await fetch(path);
    if (!validBundle(path, response)) throw new Error('Chat bundle unavailable');
    await cache.put(path, response);
  }));
  await cache.put('/index.html', html);
  await Promise.all(OPTIONAL_ASSETS.map(path => cache.add(path).catch(() => {})));
}

self.addEventListener('install', (event) => {
  event.waitUntil(installShell());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(async (keys) => {
      await Promise.all(
        keys.filter((k) => k.startsWith('jdlx-chat-cache-') && k !== CACHE_NAME).map((k) => caches.delete(k))
      );
      if (keys.includes(SHARE_TARGET_CACHE)) {
        const openClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }).catch(() => []);
        const hasPendingShareClient = openClients.some((c) => String(c.url || '').includes('share=pending'));
        if (!hasPendingShareClient) {
          await caches.delete(SHARE_TARGET_CACHE).catch(() => {});
        }
      }
    }).then(() => self.clients.claim())
  );
});

const SHARE_TARGET_CACHE = 'jdlx-share-target-temp';
const SHARE_TARGET_MAX_FILES = 10;
const SHARE_TARGET_MAX_FILE_BYTES = 60 * 1024 * 1024;
const SHARE_TARGET_MAX_TOTAL_BYTES = 100 * 1024 * 1024;

function sanitizeSwShareName(rawName, fallback) {
  const cleaned = String(rawName || '').trim().replace(/^.*[/\\]/, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+|[._]+$/g, '');
  return cleaned.slice(0, 120) || fallback;
}

async function handleShareTargetPost(request) {
  try {
    const formData = await request.formData();
    const title = String(formData.get('title') || '').trim().slice(0, 500);
    const text = String(formData.get('text') || '').trim().slice(0, 12000);
    const sharedUrl = String(formData.get('url') || '').trim().slice(0, 2000);
    const rawFiles = [];
    let skippedUnsupported = 0;
    for (const entry of formData.getAll('media')) {
      if (entry && typeof entry === 'object' && typeof entry.size === 'number') {
        if (entry.size > 0) rawFiles.push(entry);
        else skippedUnsupported += 1;
      }
    }
    const cache = await caches.open(SHARE_TARGET_CACHE);
    const existingKeys = await cache.keys();
    await Promise.all(existingKeys.map((req) => cache.delete(req).catch(() => {})));

    const filesMeta = [];
    let skippedOversized = 0;
    let skippedBatchLimit = 0;
    let totalBytes = 0;
    const limit = Math.min(rawFiles.length, SHARE_TARGET_MAX_FILES);
    const skippedCount = Math.max(0, rawFiles.length - limit);
    for (let i = 0; i < limit; i += 1) {
      const file = rawFiles[i];
      if (file.size > SHARE_TARGET_MAX_FILE_BYTES) {
        skippedOversized += 1;
        continue;
      }
      if (totalBytes + file.size > SHARE_TARGET_MAX_TOTAL_BYTES) {
        skippedBatchLimit += 1;
        continue;
      }
      totalBytes += file.size;
      const mimeType = String(file.type || 'application/octet-stream').split(';')[0].trim().toLowerCase();
      const safeName = sanitizeSwShareName(file.name, `shared_file_${i + 1}`);
      const key = `/__share_target__/file/${i}`;
      await cache.put(key, new Response(file, {
        headers: {
          'Content-Type': mimeType || 'application/octet-stream',
          'X-Jdlx-File-Name': encodeURIComponent(safeName),
          'X-Jdlx-File-Size': String(file.size),
        },
      }));
      filesMeta.push({ key, name: safeName, mimeType: mimeType || 'application/octet-stream', size: file.size });
    }

    await cache.put('/__share_target__/meta', new Response(JSON.stringify({
      id: `pwa-${Date.now()}`,
      title,
      text,
      url: sharedUrl,
      files: filesMeta,
      skippedOversized,
      skippedBatchLimit,
      skippedUnsupported,
      skippedCount,
    }), {
      headers: { 'Content-Type': 'application/json' },
    }));
  } catch {
    /* Fall through to /chat cleanly even if external share payload is malformed. */
  }
  return Response.redirect('/chat?share=pending', 303);
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Intercept PWA Web Share Target POSTs (Android Chrome/Edge Share Sheet).
  // Kept strictly isolated from push notifications and offline shell caches.
  if (event.request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share-target') {
    event.respondWith(handleShareTargetPost(event.request));
    return;
  }
  // Let network handle non-GET, API calls, or cross-origin media/CDN URLs
  if (event.request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  // The PiP embed needs its own URL. Never serve the chat shell inside it.
  if (url.pathname === '/vibe-player.html') return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/downloads/')) return;
  // Never cache streamed audio responses (e.g. JDLX Vibe online-only playback).
  if (
    event.request.destination === 'audio' ||
    /\.(mp3|ogg|opus|m4a|aac|flac|wav|webm)$/i.test(url.pathname)
  ) return;
  // The sponsored document is not an SPA route. A slow or offline request
  // must never put the cached messenger inside the chat list's own frame.
  if (url.pathname === '/sponsored.html' || url.pathname === '/sponsored' ||
      url.pathname === '/monetag-inpage.js') return;

  // Bypass SW cache completely on localhost/dev to ensure 100% fresh live Vite HMR
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.port === '5175' || url.port === '5173' || url.port === '5177') {
    return;
  }

  // SPA Navigation handling: Instant App Shell delivery with network update
  // Prevents PWA startup white screen on slow 5G/4G or fluctuating connections
  if (event.request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        // An explicit reload should give the latest deployment time to arrive.
        const reload = ['reload', 'no-cache'].includes(event.request.cache);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), reload ? 10000 : 1200);
        try {
          const networkResponse = await fetch(event.request, { signal: controller.signal, cache: 'no-store' });
          // Leave the installed offline snapshot paired with its own bundles.
          if (networkResponse?.status === 200) return networkResponse;
        } catch (e) {
          // Network timed out or offline — fallback to cached App Shell immediately
        } finally {
          if (timer != null) clearTimeout(timer);
        }

        const cached = await caches.open(CACHE_NAME).then(cache => cache.match('/index.html')).catch(() => null);
        if (cached) return cached;

        // Final fallback: try network directly without timeout
        try {
          return await fetch(event.request);
        } catch {
          // If completely offline and un-cached, return clean offline shell
          return new Response(
            '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"/><style>body{background:#09090b;color:#facc15;font-family:sans-serif;display:flex;height:100vh;align-items:center;justify-content:center;margin:0;}</style></head><body><div style="text-align:center;"><h3>JDLX Chat</h3><p style="color:#a1a1aa;font-size:13px;">Reconnecting to network...</p><button onclick="location.reload()" style="background:#facc15;color:#09090b;border:none;padding:8px 18px;border-radius:12px;font-weight:bold;cursor:pointer;">Retry</button></div></body></html>',
            { headers: { 'Content-Type': 'text/html' } }
          );
        }
      })()
    );
    return;
  }

  // Vite hashes the contents of these files. Never replace a working module
  // with an HTML fallback after the original deployment has gone away.
  if (/^\/assets\/.*\.(js|css)$/.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME).catch(() => null);
      const cached = await cache?.match(event.request).catch(() => null);
      if (validBundle(url.pathname, cached)) return cached;
      const response = await fetch(event.request, { cache: 'reload' });
      if (!validBundle(url.pathname, response)) return Response.error();
      cache?.put(event.request, response.clone()).catch(() => {});
      return response;
    })());
    return;
  }

  // Stale-While-Revalidate for other local assets
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(event.request);

      const fetchPromise = fetch(event.request).then((networkResp) => {
        if (networkResp && networkResp.status === 200 && networkResp.type === 'basic') {
          cache.put(event.request, networkResp.clone()).catch(() => {});
        }
        return networkResp;
      }).catch(() => null);

      const response = cached || (await fetchPromise);
      if (response) return response;

      // Offline and not cached: respondWith() must always receive a real Response,
      // otherwise the browser rejects the request with a network error.
      return new Response('Asset unavailable offline', {
        status: 503,
        statusText: 'Service Unavailable',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    })()
  );
});

function resolveSafeNotificationUrl(rawUrl, baseOrigin) {
  const fallback = new URL('/chat', baseOrigin).href;
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed || /^(\/\/|javascript:|data:|vbscript:)/i.test(trimmed)) return fallback;
  try {
    const parsed = new URL(trimmed, baseOrigin);
    if (parsed.origin !== baseOrigin) return fallback;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
    return parsed.href;
  } catch {
    return fallback;
  }
}

// Read-only open for the SW. indexedDB.open() CREATES the database when it
// does not exist yet — doing that here with an empty upgrade handler used to
// poison the app's databases (empty v1, no stores): the app's later open at
// the same version never fires its upgrade, stores stayed missing, identity
// writes silently failed and a fresh keypair was minted every reload.
// So: never create from the SW. When databases() is available, only open
// databases that already exist, at their actual version. The upgrade handler
// (legacy browsers without databases()) creates the exact store the app
// expects, so even a SW-first open there is harmless.
async function openSwDb(name, storeName, keyPath) {
  if (typeof indexedDB === 'undefined') return null;
  let version = 1;
  try {
    if (typeof indexedDB.databases === 'function') {
      const dbs = await indexedDB.databases();
      const found = (dbs || []).find((d) => d.name === name);
      if (!found) return null;
      version = found.version || 1;
    }
  } catch {
    /* fall through to the legacy open below */
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(name, version);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (storeName && !db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName, { keyPath });
          }
        } catch {}
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readIdbRecord(db, storeName, key) {
  if (!db) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      if (!db.objectStoreNames || !db.objectStoreNames.contains(storeName)) {
        try { db.close(); } catch {}
        return resolve(null);
      }
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => { try { db.close(); } catch {} };
      tx.onabort = () => { try { db.close(); } catch {} };
    } catch {
      try { db.close(); } catch {}
      resolve(null);
    }
  });
}

async function readSwNotificationMeta() {
  const db = await openSwDb('jdlx-chat-sw-meta', 'meta', 'key');
  return readIdbRecord(db, 'meta', 'current');
}

async function readSwIdentity(userId) {
  if (!userId) return null;
  const db = await openSwDb('jdlx-chat-e2ee', 'identity', 'userId');
  return readIdbRecord(db, 'identity', String(userId));
}

function hexToBytesSw(hex) {
  if (!hex || hex.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    out[i / 2] = parseInt(hex.substr(i, 2), 16);
  }
  return out;
}

function base64ToBytesSw(value) {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function formatMediaPreviewSw(messageType) {
  const t = String(messageType || '').toLowerCase();
  if (t === 'image' || t === 'photo') return '📷 Photo';
  if (t === 'voice' || t === 'audio') return '🎤 Voice message';
  if (t === 'video') return '🎥 Video';
  if (t === 'document' || t === 'file') return '📄 Document';
  return '📎 Attachment';
}

async function decryptChatPayloadSw(payload, meta) {
  const cipher = typeof payload?.cipher_message === 'string' ? payload.cipher_message : '';
  if (!cipher || typeof crypto === 'undefined' || !crypto?.subtle) return null;
  const roomId = String(payload?.room_id ?? '');
  if (!roomId) return null;

  try {
    const parts = cipher.split(':');
    let ivHex = '';
    let cipherHex = '';
    let aadVersion = null;
    if (parts.length === 5 && parts[2] === 'aad') {
      ivHex = parts[3];
      cipherHex = parts[4];
      aadVersion = parts[1];
    } else if (parts.length === 4) {
      ivHex = parts[2];
      cipherHex = parts[3];
    } else {
      return null;
    }

    const iv = hexToBytesSw(ivHex);
    const cipherBytes = hexToBytesSw(cipherHex);
    if (!iv.length || !cipherBytes.length) return null;

    let aesKey = null;
    const enc = new TextEncoder();

    if (cipher.startsWith('enc:v2:')) {
      if (!meta?.userId || !payload.sender_public_key) return null;
      const identity = await readSwIdentity(meta.userId);
      if (!identity?.privateKey) return null;
      const peerKey = await crypto.subtle.importKey(
        'spki',
        base64ToBytesSw(String(payload.sender_public_key).trim()),
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        []
      );
      const sharedBits = await crypto.subtle.deriveBits(
        { name: 'ECDH', public: peerKey },
        identity.privateKey,
        256
      );
      const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
      aesKey = await crypto.subtle.deriveKey(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: enc.encode('JDLX-E2EE-v2'),
          info: enc.encode(`room:${roomId}`),
        },
        hkdfKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['decrypt']
      );
    } else if (cipher.startsWith('enc:v1:')) {
      const roomSecret = meta?.roomSecretsByRoom?.[roomId];
      if (!roomSecret) return null;
      const rawSeed = `JDLX-E2EE-v1:${roomId}:${roomSecret}`;
      const hashBuffer = await crypto.subtle.digest('SHA-256', enc.encode(rawSeed));
      aesKey = await crypto.subtle.importKey(
        'raw',
        hashBuffer,
        { name: 'AES-GCM', length: 256 },
        false,
        ['decrypt']
      );
    }

    if (!aesKey) return null;
    const algo = aadVersion
      ? { name: 'AES-GCM', iv, additionalData: enc.encode(`JDLX-CHAT|${aadVersion}|room:${roomId}`) }
      : { name: 'AES-GCM', iv };
    const plainBuffer = await crypto.subtle.decrypt(algo, aesKey, cipherBytes);
    const decoded = new TextDecoder().decode(plainBuffer).trim();
    if (!decoded) return null;
    return decoded.length > 220 ? `${decoded.slice(0, 217)}…` : decoded;
  } catch {
    return null;
  }
}

// ─── Web Push (VAPID) ──────────────────────────────────────────────────────
// The backend delivers pushes with pywebpush. When a visible Chat tab exists
// the in-app toast already informs the user, so we skip the OS notification
// instead of showing it twice.
async function acknowledgeChatPush(payload) {
  // Best-effort delivery ack when the tab/app is closed so the sender gets
  // double ticks as soon as the push arrives. Uses the scoped HMAC
  // `delivery_token` — never touches cookies, auth tokens, or IndexedDB.
  if (payload.type === 'chat_message' && payload.room_id != null && payload.message_id != null && payload.delivery_token) {
    const ackRoomId = encodeURIComponent(String(payload.room_id));
    const ackMsgId = Number(payload.message_id);
    if (ackRoomId && Number.isFinite(ackMsgId) && ackMsgId > 0) {
      await fetch(`/api/chat/rooms/${ackRoomId}/delivered`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          max_id: ackMsgId,
          delivery_token: String(payload.delivery_token),
        }),
        keepalive: true,
      }).catch(() => {});
    }
  }
}

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : '' };
  }

  const targetUrl = resolveSafeNotificationUrl(payload.url, self.location.origin);
  const isCall = payload.type === 'incoming_call';

  // Stale call guard: the backend stamps each incoming_call push with an
  // expires_at (epoch ms, send + 60s — the same window as the FCM TTL and
  // the caller's ring timeout). If the push service delivers it late (e.g.
  // the phone was offline and reconnects after the caller gave up), the
  // call is already over, so never start ringing for it. Payloads without
  // expires_at (older backend) fall through to the previous behaviour.
  if (isCall) {
    const expiresAt = Number(payload.expires_at);
    if (Number.isFinite(expiresAt) && expiresAt > 0 && Date.now() > expiresAt) return;
  }

  event.waitUntil((async () => {
    // Call-ended (Web Push twin of the APK dismissal): close the ringing
    // notification for this call instead of leaving it stuck on screen.
    // Runs before the focused-app suppression below — a notification shown
    // while unfocused must still be dismissed if the app is focused now.
    if (payload.type === 'call_ended') {
      const tag = payload.tag || (payload.call_id != null ? `call_${payload.call_id}` : null);
      if (tag && typeof self.registration.getNotifications === 'function') {
        const existing = await self.registration.getNotifications({ tag });
        for (const notification of existing) notification.close();
      }
      return;
    }
    const windowClients = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    // Only suppress the OS notification when the user is actually looking at
    // the app. `visibilityState === 'visible'` is not reliable here: a tab in
    // an unfocused window, an installed PWA that Android/Chrome kept in the
    // "visible" state, and Safari/iOS PWAs all report "visible" while the
    // screen is off or another app is on top. That made background pushes
    // silently disappear. `focused` is true only for the foreground window.
    const focused = windowClients.find(client => {
      if (!client.focused || client.frameType === 'nested') return false;
      try {
        const url = new URL(client.url);
        return url.origin === self.location.origin && url.pathname !== '/vibe-player.html' &&
          !['/sponsored', '/sponsored.html'].includes(url.pathname);
      } catch { return !client.url; }
    });
    if (focused) {
      // The socket may be reconnecting. Route the same message through the
      // app's mute/lock/deduplication checks without forwarding delivery tokens.
      if (payload.type === 'chat_message' && payload.recipient_id && payload.room_id &&
          focused.url && ['/chat', '/vibe'].includes(new URL(focused.url).pathname)) {
        const detail = { type: 'chat_message', url: targetUrl };
        for (const key of ['room_id', 'recipient_id', 'message_id', 'sender_id', 'sender_name',
          'sender_public_key', 'cipher_message', 'room_title', 'title', 'body', 'message_type']) {
          if (payload[key] != null) detail[key] = payload[key];
        }
        detail.has_media = payload.has_media === true || payload.has_media === '1';
        detail.is_group = payload.is_group === true || payload.is_group === '1';
        focused.postMessage({ type: 'JDLX_CHAT_FOREGROUND_PUSH', detail });
      }
      return acknowledgeChatPush(payload);
    }

    let title = payload.title || 'JDLX Chat';
    let body = payload.body || 'You have a new notification';
    let tag = payload.tag || 'jdlx-chat';

    if (payload.type === 'chat_message') {
      let meta = await readSwNotificationMeta().catch(() => null);
      if (meta?.userId && payload.recipient_id && String(meta.userId) !== String(payload.recipient_id)) {
        meta = null;
      }

      const roomId = payload.room_id != null ? String(payload.room_id) : '';
      const senderId = payload.sender_id != null ? String(payload.sender_id) : '';
      const isGroup = payload.is_group === '1' || payload.is_group === true;
      const senderName = (
        isGroup
          ? meta?.nicknamesByUser?.[senderId]
          : (meta?.nicknamesByRoom?.[roomId] || meta?.nicknamesByUser?.[senderId])
      ) || payload.sender_name || payload.title || 'Friend';

      title = isGroup
        ? (payload.room_title || payload.title || 'Group')
        : senderName;

      const mutedUntil = meta?.mutedUntil?.[roomId];
      if (mutedUntil === 'always' || Number(mutedUntil) > Date.now()) return acknowledgeChatPush(payload);
      const showPreview = meta && typeof meta.showPreview === 'boolean' ? meta.showPreview : true;
      if (Array.isArray(meta?.lockedRoomIds) && roomId && meta.lockedRoomIds.includes(String(roomId))) {
        title = 'JDLX Chat';
        body = isGroup ? 'New group message' : 'New chat message';
      } else if (!showPreview) {
        body = isGroup ? `${senderName}: Sent you a chat` : 'Sent you a chat';
      } else if (payload.message_type === 'location' || payload.message_type === 'live_location') {
        // Coordinates are encrypted JSON — never put them in a notification.
        const locationLabel = payload.message_type === 'live_location' ? '📍 Live location' : '📍 Location';
        body = isGroup ? `${senderName}: ${locationLabel}` : locationLabel;
      } else {
        const plain = await decryptChatPayloadSw(payload, meta);
        if (plain) {
          body = isGroup ? `${senderName}: ${plain}` : plain;
        } else if (payload.has_media === '1' || payload.has_media === true) {
          const mediaText = formatMediaPreviewSw(payload.message_type);
          body = isGroup ? `${senderName}: ${mediaText}` : mediaText;
        } else if (!payload.cipher_message && payload.body && payload.body !== 'Sent you a chat') {
          body = payload.body;
        } else {
          body = isGroup ? `${senderName}: Sent you a chat` : 'Sent you a chat';
        }
      }
      if (roomId) {
        tag = `chat-room-${roomId}`;
      }
    }

    const options = {
      body,
      icon: payload.icon || '/logo192.png',
      badge: '/logo192.png',
      tag,
      renotify: true,
      // Incoming calls must not silently fade away like a chat message.
      requireInteraction: isCall,
      vibrate: Array.isArray(payload.vibrate) ? payload.vibrate : undefined,
      data: {
        url: targetUrl,
        type: isCall ? 'incoming_call' : (payload.type || 'chat'),
        roomId: payload.room_id != null ? String(payload.room_id) : undefined,
      },
    };

    await self.registration.showNotification(title, options);

    await acknowledgeChatPush(payload);
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data;
  const target = new URL(resolveSafeNotificationUrl(data?.url, self.location.origin));
  // A cold launch has no postMessage event. Keep a generic notification
  // distinguishable from a normal visit so the account's tap setting applies.
  if (data?.type && target.pathname === '/chat' && !target.search) {
    if (data.type === 'chat_message' && data.roomId) target.searchParams.set('room', data.roomId);
    else target.searchParams.set('open', 'notifications');
  }
  const targetUrl = target.href;

  event.waitUntil((async () => {
    const windowClients = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });

    for (const client of windowClients) {
      if (client.url) {
        try {
          const clientPath = new URL(client.url).pathname;
          if (clientPath === '/vibe-player.html') continue;
          if (clientPath === '/sponsored.html' || clientPath === '/sponsored') continue;
        } catch {
          // Ignore malformed client URL and fall through to focus.
        }
      }
      if ('focus' in client) {
        client.postMessage({ type: 'JDLX_CHAT_OPEN_URL', url: targetUrl });
        return client.focus();
      }
    }
    return self.clients.openWindow(targetUrl);
  })());
});
