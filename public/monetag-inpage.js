// JDLX Chat — Monetag In-Page Push loader (isolated public page only).
//
// This file is referenced ONLY by /sponsored.html, and the Vite build strips
// that reference unless MONETAG_INPAGE_PUSH_ENABLED is exactly '1'/'true'.
// It must never be included from index.html or the React app: the page it
// runs on holds no session, no storage and no user data by design.
//
// The standalone page keeps its download. Embedded, the only visible
// content can be provider UI. Never send creatives or URLs to the app.
(function () {
  'use strict'
  var framed = window.parent !== window
  var app = 'https://jdlx-chat.vercel.app'
  function notify(status) {
    if (framed) window.parent.postMessage('jdlx:slot:' + status, app)
  }

  // IPP has no publisher fill callback. Ignore pixels, invisible nodes and
  // the standalone page when deciding whether to keep space for the ad.
  // This is a layout check only. Monetag reports impressions separately.
  function hasPanel() {
    var nodes = document.querySelectorAll('body > :not(.wrap), html > :not(head):not(body)')
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i]
      var rect = node.getBoundingClientRect()
      var width = Math.min(rect.right, window.innerWidth) - Math.max(0, rect.left)
      var height = Math.min(rect.bottom, window.innerHeight) - Math.max(0, rect.top)
      if (width < 80 || height < 24) continue
      var style = window.getComputedStyle(node)
      if (style.visibility === 'visible' && Number(style.opacity) > 0) return true
    }
    return false
  }

  try {
    if (framed) document.documentElement.classList.add('framed')
    var ZONE = '12481770'
    var SRC = 'https://nap5k.com/tag.min.js'
    if (window.__jdlxMonetagInPageLoaded) return
    // Exact production origin over HTTPS only — previews/localhost never load ads.
    // In the sandboxed (opaque-origin) frame location.host is empty, so the
    // framed case relies on the path + signal-meta checks below instead;
    // those metas exist only in switch-on production builds.
    var hostOk = window.location.host === 'jdlx-chat.vercel.app' || framed
    if (window.location.protocol !== 'https:' || !hostOk) return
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
    var script = document.createElement('script')
    script.dataset.zone = ZONE
    script.src = SRC
    script.async = true
    script.referrerPolicy = 'no-referrer'
    if (framed) {
      notify('ready')
      script.onerror = function () { notify('empty') }
      var showing = false
      var timer = setInterval(function () {
        if (hasPanel()) {
          if (!showing) notify('panel')
          showing = true
        } else if (showing) {
          clearInterval(timer)
          notify('empty')
        }
      }, 750)
    }
    document.head.appendChild(script)
  } catch (_) {
    notify('empty')
  }
})()
