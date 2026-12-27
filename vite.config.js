import { defineConfig, loadEnv } from 'vite'
import { monetagHeadTags } from './src/utils/websiteAds.js'
import {
  applyMonetagInPagePushBlock,
  monetagInPageHeadTags,
  parseMonetagInPageEnabled,
  resolveAllowedMonetagInPageHosts,
  resolveAllowedMonetagInPageZones,
} from './src/utils/monetagInPage.js'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { verifyApkRelease } from './scripts/apk-release.mjs'

// Monetag In-Page Push switch (MONETAG_INPAGE_PUSH_ENABLED). Independent of
// the Direct Link and of the server ads-config toggles; OFF unless the exact
// value is '1'/'true'. The SPA shell only ever receives a signal <meta> —
// the ad script itself loads solely on the isolated /sponsored.html page
// (see monetagInPageIsolatedPagePlugin below and src/utils/monetagInPage.js).
let monetagInPageEnabled = false
let monetagAllowedZones = []
let monetagAllowedHosts = []

function websiteAdMetadata() {
  let tags = []
  return {
    name: 'website-ad-metadata',
    apply: 'build',
    configResolved({ mode, envDir }) {
      if (process.env.JDLX_ANDROID_BUILD !== '1') {
        const env = {
          ...loadEnv(mode, envDir, ['MONETAG_', 'VERCEL_']),
          VERCEL_URL: process.env.VERCEL_URL || '',
          VERCEL_BRANCH_URL: process.env.VERCEL_BRANCH_URL || '',
          VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL || '',
          MONETAG_ALLOWED_HOSTS: process.env.MONETAG_ALLOWED_HOSTS || loadEnv(mode, envDir, 'MONETAG_').MONETAG_ALLOWED_HOSTS || '',
        }
        tags = monetagHeadTags(env)
        monetagInPageEnabled = parseMonetagInPageEnabled(env.MONETAG_INPAGE_PUSH_ENABLED)
        monetagAllowedZones = resolveAllowedMonetagInPageZones(env)
        monetagAllowedHosts = resolveAllowedMonetagInPageHosts(env)
        tags = [...tags, ...monetagInPageHeadTags(env)]
      }
    },
    transformIndexHtml: () => tags,
  }
}

// Keep or strip the Monetag loader block in the isolated public page. A
// disabled build must ship no loader reference at all (fail-closed); an
// enabled build with a missing/duplicated block fails loudly.
function monetagInPageIsolatedPagePlugin() {
  return {
    name: 'monetag-inpage-isolated-page',
    apply: 'build',
    closeBundle() {
      const pagePath = 'dist/sponsored.html'
      let html
      try {
        html = readFileSync(pagePath, 'utf8')
      } catch {
        if (monetagInPageEnabled) {
          throw new Error('Monetag In-Page Push enabled but dist/sponsored.html is missing')
        }
        return
      }
      let next = applyMonetagInPagePushBlock(html, monetagInPageEnabled, monetagAllowedZones, monetagAllowedHosts)
      if (monetagInPageEnabled) {
        // Keep the publisher code in the initial HTML of this page alone.
        // Pin the exact loader bytes rather than granting general inline JS.
        const loader = readFileSync('dist/monetag-inpage.js', 'utf8').replaceAll('\r\n', '\n')
        const tag = '<script src="/monetag-inpage.js"></script>'
        if (next.split(tag).length !== 2 || !next.split('</head>')[0].includes(tag)
          || /<\/script/i.test(loader)) {
          throw new Error('Expected a single safe In-Page Push loader in the sponsored page head')
        }
        const hash = createHash('sha256').update(loader).digest('base64')
        const csp = JSON.parse(readFileSync('vercel.json', 'utf8')).headers
        const cfHeaders = readFileSync('public/_headers', 'utf8')
        for (const route of ['/sponsored.html', '/sponsored']) {
          const rule = csp.find(entry => entry.source === route)
          const policy = rule?.headers.find(h => h.key === 'Content-Security-Policy')?.value
          if (!policy?.includes(`'sha256-${hash}'`) || !cfHeaders.includes(`'sha256-${hash}'`)) {
            throw new Error(`Pin the sponsored loader 'sha256-${hash}' on ${route} in vercel.json and public/_headers`)
          }
        }
        next = next.replace(tag, () => `<script>${loader}</script>`)
      }
      if (next !== html) writeFileSync(pagePath, next)
      // Disabled deployments ship no loader file at all, so there is nothing
      // a stray page could include to reach the advertising script.
      if (!monetagInPageEnabled) rmSync('dist/monetag-inpage.js', { force: true })
    },
  }
}

const playRelease = process.env.JDLX_ANDROID_BUILD === '1' && process.env.JDLX_ANDROID_CHANNEL === 'play'
  ? JSON.parse(readFileSync('android/play-release.json', 'utf8'))
  : null

export default defineConfig({
  define: {
    __JDLX_ANDROID_BUILD__: JSON.stringify(process.env.JDLX_ANDROID_BUILD === '1'),
    __JDLX_PLAY_BUILD__: JSON.stringify(Boolean(playRelease)),
    __JDLX_PLAY_RELEASE__: JSON.stringify(playRelease),
  },
  plugins: [
    react(),
    tailwindcss(),
    playRelease && {
      name: 'play-release-marker',
      apply: 'build',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'jdlx-play-release.json', source: JSON.stringify(playRelease) })
      },
    },
    websiteAdMetadata(),
    monetagInPageIsolatedPagePlugin(),
    {
      name: 'verify-apk-download',
      apply: 'build',
      async writeBundle({ dir }) {
        // Android sync removes downloads from its assets and builds the new APK next.
        if (process.env.JDLX_ANDROID_BUILD !== '1') {
          await verifyApkRelease(join(dir, 'downloads'))
        }
      },
    },
    {
      name: 'sw-build-version',
      apply: 'build',
      writeBundle({ dir }, bundle) {
        // The first visit downloads these before the worker controls the page.
        // Include static dependencies, without pulling in every lazy page/worker.
        const assets = new Set()
        function include(file) {
          const chunk = bundle[file]
          if (chunk?.type !== 'chunk' || assets.has(file)) return
          assets.add(file)
          for (const css of chunk.viteMetadata?.importedCss || []) assets.add(css)
          for (const dependency of chunk.imports) include(dependency)
        }
        const screens = new Set([
          'ChatLogin', 'ChatConversation', 'RecoveryPinModal', 'TermsAndConditions',
          'CallHistorySheet', 'MemoriesModal', 'StatusComposerModal',
        ])
        for (const chunk of Object.values(bundle)) {
          if (chunk.type === 'chunk' && (chunk.isEntry || screens.has(chunk.name))) include(chunk.fileName)
        }
        const buildId = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 10) || String(Date.now())
        const swPath = join(dir, 'sw.js')
        const source = readFileSync(swPath, 'utf8')
        const urls = [...assets].map(file => JSON.stringify('/' + file))
        writeFileSync(swPath, source.replaceAll('__BUILD_ID__', buildId)
          .replace('/* __CHAT_SHELL_ASSETS__ */', urls.join(', ')))
      },
      closeBundle() {

        // The CSP in vercel.json pins the inline theme script by SHA-256. If
        // that script ever changes without updating the hash, the browser would
        // silently block it. Fail the build instead of shipping a broken CSP.
        try {
          const html = readFileSync('dist/index.html', 'utf8')
          const inline = /<script>([\s\S]*?)<\/script>/.exec(html)
          const csp = readFileSync('vercel.json', 'utf8')
          const cfHeaders = readFileSync('public/_headers', 'utf8')
          const pinned = /sha256-([A-Za-z0-9+/=]+)/.exec(csp)
          if (inline && pinned) {
            const actual = createHash('sha256').update(inline[1]).digest('base64')
            if (actual !== pinned[1] || !cfHeaders.includes(`sha256-${actual}`)) {
              throw new Error(
                `CSP hash mismatch: inline theme script hashes to sha256-${actual}. ` +
                  'Update the Content-Security-Policy in vercel.json and public/_headers.'
              )
            }
          }
        } catch (error) {
          if (String(error?.message).startsWith('CSP hash mismatch')) throw error
        }
      }
    }
  ],
  build: {
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Keep the rarely-changing framework and auth SDK in their own long-lived
        // chunks so an app-code deploy does not invalidate the whole bundle.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('@supabase')) return 'supabase'
          if (id.includes('react-router')) return 'router'
          if (id.includes('/react-dom/') || id.includes('/react/') || id.includes('/scheduler/')) {
            return 'react-vendor'
          }
          return undefined
        }
      }
    }
  },
  server: {
    port: 5177,
    host: true,
  },
  preview: {
    port: 5177,
    host: true,
  },
})
