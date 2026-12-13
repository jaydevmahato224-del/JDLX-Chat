// JDLX Chat — Monetag In-Page Push loader (isolated public page only).
//
// This file is referenced ONLY by /sponsored.html, and the Vite build strips
// that reference unless MONETAG_INPAGE_PUSH_ENABLED is exactly '1'/'true'.
// It must never be included from index.html or the React app: the page it
// runs on holds no session, no storage and no user data by design.
//
// Behaviour mirrors Monetag's official snippet semantics: create a script
// element, set dataset.zone + src, append it to the last available of
// documentElement/body. Extra guards below make duplicate loads impossible
// and keep every failure non-fatal (the host page keeps working ad-free).
(function () {
  'use strict'
  try {
    var ZONE = '12481770'
    var SRC = 'https://nap5k.com/tag.min.js'
    if (window.__jdlxMonetagInPageLoaded) return
    // Exact production origin over HTTPS only — previews/localhost never load ads.
    if (window.location.protocol !== 'https:' || window.location.host !== 'jdlx-chat.vercel.app') return
    // Isolated page only. If this tag were ever copied into the SPA shell,
    // these path checks refuse to run on login/chat/app routes.
    if (window.location.pathname !== '/sponsored.html' && window.location.pathname !== '/sponsored') return
    var enabledMeta = document.querySelector('meta[name="jdlx-monetag-inpage"]')
    var zoneMeta = document.querySelector('meta[name="jdlx-monetag-inpage-zone"]')
    if (!enabledMeta || enabledMeta.content !== '1') return
    if (!zoneMeta || zoneMeta.content !== ZONE) return
    if (document.querySelector('script[data-zone="' + ZONE + '"], script[src="' + SRC + '"]')) {
      window.__jdlxMonetagInPageLoaded = true
      return
    }
    window.__jdlxMonetagInPageLoaded = true
    var parent = [document.documentElement, document.body].filter(Boolean).pop()
    if (!parent) return
    var script = document.createElement('script')
    script.dataset.zone = ZONE
    script.src = SRC
    script.async = true
    script.referrerPolicy = 'no-referrer'
    parent.appendChild(script)
  } catch (_) {
    // Fail closed and silent: an ad-loader failure must never affect the page.
  }
})()
