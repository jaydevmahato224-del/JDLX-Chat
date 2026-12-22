import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decideNativeBackAction,
  dispatchRegisteredNativeBackHandlers,
  registerNativeBackHandler,
} from './nativeBackHandler.js'

test('registerNativeBackHandler runs LIFO, isolates failures, and unregisters cleanly', () => {
  const calls = []
  const offBottom = registerNativeBackHandler(() => {
    calls.push('bottom')
    return true
  })
  const offFaulty = registerNativeBackHandler(() => {
    calls.push('faulty')
    throw new Error('boom')
  })
  const offTop = registerNativeBackHandler(() => {
    calls.push('top-pass')
    return false
  })

  // Top returns false -> faulty throws (ignored) -> bottom consumes and returns 'handled'
  assert.equal(dispatchRegisteredNativeBackHandlers({ canGoBack: true }), 'handled')
  assert.deepEqual(calls, ['top-pass', 'faulty', 'bottom'])

  // Top explicit exit stops lower handlers immediately
  calls.length = 0
  const offExit = registerNativeBackHandler(() => {
    calls.push('top-exit')
    return 'exit'
  })
  assert.equal(dispatchRegisteredNativeBackHandlers({ canGoBack: true }), 'exit')
  assert.deepEqual(calls, ['top-exit'])

  offExit()
  offTop()
  offFaulty()
  offBottom()
  assert.equal(dispatchRegisteredNativeBackHandlers({ canGoBack: true }), 'unhandled')
})

test('decideNativeBackAction handles /login, /about, /privacy, /terms, /chat, and /admin accurately', () => {
  // Consumed overlay/handler -> noop
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/chat', handlerOutcome: 'handled' }),
    { type: 'noop' }
  )
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/chat', handlerOutcome: 'exit' }),
    { type: 'exit' }
  )

  // /login -> /about -> /privacy chain navigates back cleanly, then exits at /login root
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/privacy', historyIdx: 2, canGoBack: true }),
    { type: 'back' }
  )
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/about', historyIdx: 1, canGoBack: true }),
    { type: 'back' }
  )
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/login', historyIdx: 0, canGoBack: false }),
    { type: 'exit' }
  )
  // Even if WebView still has earlier history after accepting terms + replace onto /login,
  // pressing Back on /login exits instead of bouncing
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/login', historyIdx: 1, canGoBack: true }),
    { type: 'exit' }
  )

  // Profile -> Change Password (`/login?change-password=1`) while authed returns to /chat
  assert.deepEqual(
    decideNativeBackAction({
      pathname: '/login',
      search: '?change-password=1',
      historyIdx: 1,
      canGoBack: true,
      isChatAuthed: true,
    }),
    { type: 'back' }
  )
  assert.deepEqual(
    decideNativeBackAction({
      pathname: '/login',
      search: '?change-password=1',
      historyIdx: 0,
      canGoBack: false,
      isChatAuthed: true,
    }),
    { type: 'replace', to: '/chat' }
  )

  // /terms when signed out & visited from /login or standalone returns to /login
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/terms', historyIdx: 1, canGoBack: true, isChatAuthed: false }),
    { type: 'back' }
  )
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/terms', historyIdx: 0, canGoBack: false, isChatAuthed: false }),
    { type: 'replace', to: '/login' }
  )

  // Mandatory /terms gate when signed in without prior history exits instead of looping into /chat
  assert.deepEqual(
    decideNativeBackAction({
      pathname: '/terms',
      historyIdx: 0,
      canGoBack: false,
      isChatAuthed: true,
      termsAccepted: false,
    }),
    { type: 'exit' }
  )

  // /chat list view (once ChatConversation overlays and mobile chat view are closed) exits app
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/chat', historyIdx: 2, canGoBack: true, isChatAuthed: true }),
    { type: 'exit' }
  )
  // During an active call, Back MUST background the app instead of exiting and cutting the call
  assert.deepEqual(
    decideNativeBackAction({
      pathname: '/chat',
      historyIdx: 2,
      canGoBack: true,
      isChatAuthed: true,
      hasActiveCall: true,
    }),
    { type: 'background' }
  )
  assert.deepEqual(
    decideNativeBackAction({
      pathname: '/chat',
      handlerOutcome: 'exit',
      hasActiveCall: true,
    }),
    { type: 'background' }
  )
  assert.deepEqual(
    decideNativeBackAction({
      pathname: '/login',
      historyIdx: 0,
      canGoBack: false,
      hasActiveCall: true,
    }),
    { type: 'background' }
  )
  assert.deepEqual(
    decideNativeBackAction({
      pathname: '/vibe',
      historyIdx: 1,
      canGoBack: true,
      isChatAuthed: true,
      termsAccepted: true,
      hasActiveCall: true,
    }),
    { type: 'replace', to: '/chat' }
  )

  // /vibe fallback returns to /chat when authed & terms accepted, /login when signed out
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/vibe', historyIdx: 1, canGoBack: true, isChatAuthed: true, termsAccepted: true }),
    { type: 'replace', to: '/chat' }
  )
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/vibe', historyIdx: 0, canGoBack: false, isChatAuthed: false }),
    { type: 'replace', to: '/login' }
  )
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/vibe', historyIdx: 0, canGoBack: false, isChatAuthed: true, termsAccepted: false }),
    { type: 'exit' }
  )

  // /admin goes back when navigated from another screen, or exits when opened directly
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/admin', historyIdx: 1, canGoBack: true }),
    { type: 'back' }
  )
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/admin', historyIdx: 0, canGoBack: false }),
    { type: 'exit' }
  )

  // Standalone /about or /privacy without router history replaces safely to home route
  assert.deepEqual(
    decideNativeBackAction({ pathname: '/about', historyIdx: 0, canGoBack: false, isChatAuthed: false }),
    { type: 'replace', to: '/login' }
  )
  assert.deepEqual(
    decideNativeBackAction({
      pathname: '/privacy',
      historyIdx: 0,
      canGoBack: false,
      isChatAuthed: true,
      termsAccepted: true,
    }),
    { type: 'replace', to: '/chat' }
  )

  // Compliance subpages behave like /privacy when opened directly on the APK
  for (const pathname of ['/grievance', '/child-safety', '/account-deletion-policy', '/delete-account', '/support']) {
    assert.deepEqual(
      decideNativeBackAction({ pathname, historyIdx: 0, canGoBack: false, isChatAuthed: false }),
      { type: 'replace', to: '/login' }
    )
    assert.deepEqual(
      decideNativeBackAction({
        pathname,
        historyIdx: 0,
        canGoBack: false,
        isChatAuthed: true,
        termsAccepted: true,
      }),
      { type: 'replace', to: '/chat' }
    )
  }
})
