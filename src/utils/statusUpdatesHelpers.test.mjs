import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  buildCollapsedAvatarStack,
  buildStatusRingSegments,
  formatCompactStatusTime,
  getFeaturedStatus,
  getMyStatusSublabel,
  getStatusMediaKind,
  getTotalMyStatusViews,
  summarizeUpdatesSubtitle,
} from './statusUpdatesHelpers.js'

test('getStatusMediaKind distinguishes music, video, image, and text statuses', () => {
  assert.equal(getStatusMediaKind({ status_type: 'text', music_track_id: 'trk_1' }), 'music')
  assert.equal(getStatusMediaKind({ status_type: 'video' }), 'video')
  assert.equal(getStatusMediaKind({ status_type: 'image' }), 'image')
  assert.equal(getStatusMediaKind({ status_type: 'text' }), 'text')
  assert.equal(getStatusMediaKind(null), 'text')
})

test('getFeaturedStatus prefers newest unseen item, falling back to newest overall', () => {
  const olderUnseen = { id: 1, viewed_by_me: false, created_at: '2026-12-27T10:00:00Z' }
  const newerUnseen = { id: 2, viewed_by_me: false, created_at: '2026-12-27T11:00:00Z' }
  const newestViewed = { id: 3, viewed_by_me: true, created_at: '2026-12-27T12:00:00Z' }
  assert.equal(getFeaturedStatus([olderUnseen, newestViewed, newerUnseen]).id, 2)
  assert.equal(getFeaturedStatus([newestViewed]).id, 3)
  assert.equal(getFeaturedStatus([]), null)
})

test('buildStatusRingSegments generates full circle for 1 status and segmented arcs for multiple', () => {
  const one = buildStatusRingSegments([{ id: 1, viewed_by_me: false }], { radius: 25 })
  assert.equal(one.segments.length, 1)
  assert.equal(one.segments[0].unseen, true)

  const three = buildStatusRingSegments(
    [
      { id: 1, viewed_by_me: true },
      { id: 2, viewed_by_me: false },
      { id: 3, viewed_by_me: true },
    ],
    { radius: 25 },
  )
  assert.equal(three.segments.length, 3)
  assert.deepEqual(three.segments.map((s) => s.unseen), [false, true, false])
  // Dash offsets must step monotonically downward around the ring
  assert.ok(Number(three.segments[1].strokeDashoffset) < 0)
  assert.ok(Number(three.segments[2].strokeDashoffset) < Number(three.segments[1].strokeDashoffset))

  // Capped at maxSegments while preserving unseen signal
  const many = Array.from({ length: 16 }, (_, i) => ({ id: i, viewed_by_me: i !== 15 }))
  const capped = buildStatusRingSegments(many, { maxSegments: 12 })
  assert.equal(capped.segments.length, 12)
  assert.equal(capped.segments[11].unseen, true)

  // Owner ring always renders gold/active segments
  const mine = buildStatusRingSegments(
    [{ id: 1, viewed_by_me: true }, { id: 2, viewed_by_me: true }],
    { isMe: true },
  )
  assert.deepEqual(mine.segments.map((s) => s.unseen), [true, true])
})

test('summarizeUpdatesSubtitle and getMyStatusSublabel reflect upload, unseen, viewed, and views', () => {
  assert.deepEqual(
    summarizeUpdatesSubtitle({ statusUploadPhase: 'failed' }),
    { text: 'Upload failed · Tap to retry', tone: 'error' },
  )
  assert.equal(
    summarizeUpdatesSubtitle({ statusUploadPhase: 'uploading', statusUploadProgress: 64 }).text,
    'Uploading update 64%…',
  )
  assert.equal(
    summarizeUpdatesSubtitle({
      friendStatuses: [{ user_id: 2, unseen_count: 2 }],
      unseenStatusCount: 2,
      firstUnseenName: 'Aarav',
    }).text,
    'Aarav · 2 new',
  )
  assert.equal(
    summarizeUpdatesSubtitle({
      friendStatuses: [{ user_id: 2, unseen_count: 0 }],
      latestFriendName: 'Jaydev',
    }).text,
    'Jaydev · Viewed',
  )
  assert.equal(
    summarizeUpdatesSubtitle({
      myStatuses: [{ id: 1, views_count: 3 }, { id: 2, views_count: 2 }],
    }).text,
    '2 updates · 5 views',
  )
  assert.equal(getTotalMyStatusViews([{ views_count: 4 }, { views_count: 1 }]), 5)
  assert.equal(getMyStatusSublabel({ myStatuses: [{ views_count: 1 }] }), '1 view')
  assert.equal(getMyStatusSublabel({ myStatuses: [] }), 'Add update')
  assert.equal(getMyStatusSublabel({ statusUploadFailed: true }), 'Tap to retry')
})

test('buildCollapsedAvatarStack prioritizes friends before self and caps at limit', () => {
  const stack = buildCollapsedAvatarStack({
    myStatuses: [{ id: 1 }],
    friendStatuses: [
      { user_id: 2, name: 'Riya', unseen_count: 1, avatar: 'https://example.com/r.jpg' },
      { user_id: 3, name: 'Dev', unseen_count: 0, avatar: '' },
    ],
    chatUser: { name: 'Jaydev' },
    getFriendName: (fb) => fb.name,
    limit: 3,
  })
  assert.equal(stack.length, 3)
  assert.deepEqual(stack.map((i) => i.label), ['Riya', 'Dev', 'Your status'])
  assert.deepEqual(stack.map((i) => i.unseen), [true, false, false])
})

test('formatCompactStatusTime outputs concise relative strings', () => {
  const now = Date.now()
  assert.equal(formatCompactStatusTime(new Date(now - 10_000).toISOString()), 'now')
  assert.equal(formatCompactStatusTime(new Date(now - 15 * 60_000).toISOString()), '15m')
  assert.equal(formatCompactStatusTime(new Date(now - 3 * 3600_000).toISOString()), '3h')
  assert.equal(formatCompactStatusTime(''), '')
})

test('expanding inline Updates keeps VibeBottomNav visible while preserving ad gate', () => {
  const conv = readFileSync(new URL('../pages/ChatConversation.jsx', import.meta.url), 'utf8')
  // Inline Updates expansion remains part of adsBlockingSheetOpen (advertising.md contract)
  assert.match(conv, /const adsBlockingSheetOpen = modalBlockingSheetOpen \|\| \(showViewedStatuses && !isVibeRoute\)/)
  // vibeNavBlockingOverlay uses modalBlockingSheetOpen so bottom nav never hides on inline Updates expand
  assert.match(conv, /const vibeNavBlockingOverlay = Boolean\(\s*modalBlockingSheetOpen/)
  assert.doesNotMatch(conv, /const vibeNavBlockingOverlay = Boolean\(\s*adsBlockingSheetOpen/)
})

test('StatusUpdatesSection SSR renders collapsed, expanded, valid non-nested buttons, and retry state', async () => {
  const { build } = await import('esbuild')
  const React = (await import('react')).default
  const { renderToStaticMarkup } = await import('react-dom/server')
  const res = await build({
    entryPoints: [fileURLToPath(new URL('../components/StatusUpdatesSection.jsx', import.meta.url))],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    logLevel: 'silent',
    external: ['react', 'react/jsx-runtime', 'lucide-react'],
    define: { 'import.meta.env': '{}' },
    plugins: [{
      name: 'stub-status-upload',
      setup(b) {
        b.onLoad({ filter: /statusUpload\.js$/ }, () => ({
          contents: `
            export function useStatusUpload(selector) {
              const state = { phase: 'idle', progress: 0, error: '' }
              return selector ? selector(state) : state
            }
          `,
          loader: 'js',
        }))
      },
    }],
  })
  const mod = { exports: {} }
  const req = createRequire(import.meta.url)
  new Function('require', 'module', 'exports', res.outputFiles[0].text)(req, mod, mod.exports)
  const StatusUpdatesSection = mod.exports.default

  const friend = {
    user_id: 42,
    name: 'Jaydev Mahato',
    username: 'jaydev_01',
    avatar: '',
    unseen_count: 1,
    total_count: 2,
    statuses: [
      { id: 101, status_type: 'text', viewed_by_me: true, created_at: new Date(Date.now() - 3600_000).toISOString() },
      { id: 102, status_type: 'image', viewed_by_me: false, created_at: new Date(Date.now() - 600_000).toISOString() },
    ],
  }

  const collapsedHtml = renderToStaticMarkup(React.createElement(StatusUpdatesSection, {
    isLight: false,
    showStatusRings: false,
    myStatuses: [],
    friendStatuses: [friend],
    chatUser: { name: 'Jaydev' },
    unseenStatusCount: 1,
    getFriendDisplayName: (fb) => fb.name,
  }))
  assert.match(collapsedHtml, /aria-expanded="false"/)
  assert.match(collapsedHtml, /Jaydev Mahato · 1 new/)
  assert.match(collapsedHtml, /class="status-avatar-stack flex items-center -space-x-2 "/)
  {
    const tags = collapsedHtml.match(/<\/?button\b/g) || []
    let depth = 0
    for (const tag of tags) {
      depth += tag === '<button' ? 1 : -1
      assert.ok(depth <= 1, 'Found nested <button> element in collapsed markup')
      assert.ok(depth >= 0, 'Found unmatched </button> element in collapsed markup')
    }
  }

  const expandedHtml = renderToStaticMarkup(React.createElement(StatusUpdatesSection, {
    isLight: false,
    showStatusRings: true,
    myStatuses: [{ id: 1, status_type: 'text', views_count: 3, created_at: new Date().toISOString() }],
    friendStatuses: [friend],
    chatUser: { name: 'Jaydev' },
    unseenStatusCount: 1,
    getFriendDisplayName: (fb) => fb.name,
  }))
  assert.match(expandedHtml, /aria-expanded="true"/)
  assert.match(expandedHtml, /status-stories-reveal relative z-10 is-open/)
  assert.match(expandedHtml, /3 views/)
  assert.match(expandedHtml, /Photo status/)
  assert.match(expandedHtml, /aria-label="Create new status"/)
  // Ensure no button is nested inside another button
  const buttonMatches = expandedHtml.match(/<\/?button\b/g) || []
  let depth = 0
  for (const tag of buttonMatches) {
    depth += tag === '<button' ? 1 : -1
    assert.ok(depth <= 1, 'Found nested <button> element')
    assert.ok(depth >= 0, 'Found unmatched </button> element')
  }

  const failedHtml = renderToStaticMarkup(React.createElement(StatusUpdatesSection, {
    isLight: true,
    showStatusRings: true,
    myStatuses: [],
    friendStatuses: [],
    chatUser: { name: 'Jaydev' },
    statusUploadPhase: 'failed',
    statusUploadFailed: true,
    getFriendDisplayName: (fb) => fb.name,
  }))
  assert.match(failedHtml, /Upload failed · Tap to retry/)
  assert.match(failedHtml, /Tap to retry/)
  assert.doesNotMatch(failedHtml, /aria-label="Create new status"/)

  const uploadingHtml = renderToStaticMarkup(React.createElement(StatusUpdatesSection, {
    isLight: false,
    showStatusRings: true,
    myStatuses: [],
    friendStatuses: [],
    chatUser: { name: 'Jaydev' },
    statusUploadPhase: 'uploading',
    uploadingStatus: true,
    getFriendDisplayName: (fb) => fb.name,
  }))
  assert.match(uploadingHtml, /Uploading update…/)
  assert.match(uploadingHtml, /disabled=""/)
  assert.doesNotMatch(uploadingHtml, /aria-label="Create new status"/)
})
