// JDLX Chat — Monetag In-Page Push loader (isolated public page only).
//
// Vite embeds this file in the head of /sponsored.html only on enabled
// web builds. Its SHA-256 is pinned in the two sponsored page CSP rules.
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
    // A fixed-position card can sit inside a zero-height provider wrapper.
    var nodes = document.querySelectorAll('body > :not(.wrap), body > :not(.wrap) *, html > :not(head):not(body)')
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
    var SRC = 'https://nap5k.com/tag.min.js'
    if (window.__jdlxMonetagInPageLoaded) return
    var enabledMeta = document.querySelector('meta[name="jdlx-monetag-inpage"]')
    var zoneMeta = document.querySelector('meta[name="jdlx-monetag-inpage-zone"]')
    if (!enabledMeta || enabledMeta.content !== '1') return
    if (!zoneMeta) return
    // Allow official JDLX domains plus explicitly allowlisted build hosts
    // (custom/preview deploys); never bypass HTTPS or accept wildcard origins.
    var allowedHosts = {
      'jdlx-chat.vercel.app': true,
      'chat.jdlxmobile.in': true,
      'www.chat.jdlxmobile.in': true
    }
    var extraHostsRaw = (enabledMeta.getAttribute && enabledMeta.getAttribute('data-allowed-hosts')) || ''
    var extraHostsList = String(extraHostsRaw).split(',')
    for (var h = 0; h < extraHostsList.length; h++) {
      var candidateHost = extraHostsList[h].trim().toLowerCase()
      if (/^[a-z0-9.-]+$/.test(candidateHost) && candidateHost.indexOf('.') > 0) allowedHosts[candidateHost] = true
    }
    var currentHost = String(window.location.host || '').toLowerCase()
    if (window.location.protocol !== 'https:' || !allowedHosts[currentHost]) return
    app = 'https://' + currentHost
    // Isolated page only. If this tag were ever copied into the SPA shell,
    // these path checks refuse to run on login/chat/app routes.
    if (window.location.pathname !== '/sponsored.html' && window.location.pathname !== '/sponsored') return
    // Only publisher-allowlisted numeric zones may override the default zone,
    // and only when embedded inside our own chat frame. Direct public visits
    // always use the shipped default zone so ?zone=<arbitrary> cannot hijack tags.
    var defaultZone = (/^[1-9][0-9]*$/.test(zoneMeta.content || '') && zoneMeta.content.length <= 20) ? zoneMeta.content : '12481770'
    var allowedRaw = (zoneMeta.getAttribute && zoneMeta.getAttribute('data-allowed-zones')) || defaultZone
    var allowedZones = {}
    var allowedList = String(allowedRaw).split(',')
    for (var z = 0; z < allowedList.length; z++) {
      var candidate = allowedList[z].trim()
      if (/^[1-9][0-9]*$/.test(candidate) && candidate.length <= 20) allowedZones[candidate] = true
    }
    allowedZones[defaultZone] = true
    var zoneParam = ''
    try { zoneParam = framed ? (new URLSearchParams(window.location.search).get('zone') || '') : '' } catch (_) {}
    var ZONE = (/^[1-9][0-9]*$/.test(zoneParam) && zoneParam.length <= 20 && allowedZones[zoneParam]) ? zoneParam : (defaultZone || '12481770')
    if (document.querySelector('script[data-zone="' + ZONE + '"], script[src="' + SRC + '"]')) {
      window.__jdlxMonetagInPageLoaded = true
      return
    }
    window.__jdlxMonetagInPageLoaded = true
    // Publisher's exact In-Page Push code. The page enforces no-referrer.
    ;(function(s){s.dataset.zone=ZONE,s.src='https://nap5k.com/tag.min.js'})([document.documentElement, document.body].filter(Boolean).pop().appendChild(document.createElement('script')))
    if (framed) {
      notify('ready')
      var script = document.querySelector('script[data-zone="' + ZONE + '"]')
      if (script) script.onerror = function () { notify('empty') }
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
  } catch (_) {
    notify('empty')
  }
})()
