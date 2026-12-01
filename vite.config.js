import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { assertAppEnv } from './config/envGuard.js'

const SW_TEMPLATE = fileURLToPath(new URL('./src/sw/firebase-messaging-sw.template.js', import.meta.url))
const SW_FILE = 'firebase-messaging-sw.js'

const ROBOTS_DISALLOW_ALL = 'User-agent: *\nDisallow: /\n'
const DEMO_ASSETS = fileURLToPath(new URL('./src/demo/assets/', import.meta.url))
const PROD_MANIFEST = fileURLToPath(new URL('./public/manifest.webmanifest', import.meta.url))

// Files only demo builds ship: robots.txt, the DEMO-banded icons (scripts/demo/make-demo-icons.ps1)
// and a manifest with a distinct app name, so an installed demo can't pass for the real app.
function demoFiles() {
  const png = (name) => ({ type: 'image/png', source: readFileSync(DEMO_ASSETS + name) })
  const manifest = JSON.parse(readFileSync(PROD_MANIFEST, 'utf8'))
  return {
    'robots.txt': { type: 'text/plain', source: ROBOTS_DISALLOW_ALL },
    'demo-favicon.png': png('demo-favicon.png'),
    'icons/demo-icon-192.png': png('demo-icon-192.png'),
    'icons/demo-icon-512.png': png('demo-icon-512.png'),
    'demo.webmanifest': {
      type: 'application/manifest+json',
      source: JSON.stringify({
        ...manifest,
        name: 'SV Smart Aide DEMO',
        short_name: 'Smart Aide DEMO',
        description: 'Demo environment with fictional data. Not the live SV Smart Aide app.',
        icons: [
          { src: '/icons/demo-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/demo-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        ],
      }, null, 2),
    },
  }
}

// index.html links swapped in demo builds. Each one must match, so an index.html edit can't
// silently ship the production icon or app name in the demo.
const DEMO_HTML_SWAPS = [
  ['<link rel="icon" type="image/jpeg" href="/favicon.jpg" />', '<link rel="icon" type="image/png" href="/demo-favicon.png" />'],
  ['<link rel="apple-touch-icon" href="/icons/icon-192.png" />', '<link rel="apple-touch-icon" href="/icons/demo-icon-192.png" />'],
  ['<link rel="manifest" href="/manifest.webmanifest" />', '<link rel="manifest" href="/demo.webmanifest" />'],
  ['<meta name="apple-mobile-web-app-title" content="Smart Aide" />', '<meta name="apple-mobile-web-app-title" content="Smart Aide DEMO" />'],
]

function toDemoHtml(html) {
  return DEMO_HTML_SWAPS.reduce((current, [from, to]) => {
    if (!current.includes(from)) throw new Error(`Demo build: index.html no longer contains ${from}`)
    return current.replace(from, to)
  }, html)
}

// Renders the messaging service worker with this build's Firebase config. Demo builds
// get no service worker, so they never register for push notifications, and are kept
// out of search engines (noindex meta tag + robots.txt; hosting adds X-Robots-Tag).
function firebaseEnvPlugin(env) {
  const isDemo = env.VITE_APP_ENV === 'demo'
  const emitServiceWorker = !isDemo
  const renderServiceWorker = () => {
    const template = readFileSync(SW_TEMPLATE, 'utf8')
    if (!template.includes('__FIREBASE_CONFIG__')) throw new Error(`${SW_TEMPLATE} is missing __FIREBASE_CONFIG__`)
    const config = JSON.stringify({
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: env.VITE_FIREBASE_APP_ID,
    }, null, 2)
    return template.replace('__FIREBASE_CONFIG__', () => config)
  }

  return {
    name: 'sv-firebase-env',
    configureServer(server) {
      if (isDemo) {
        for (const [fileName, { type, source }] of Object.entries(demoFiles())) {
          server.middlewares.use(`/${fileName}`, (req, res) => {
            res.setHeader('Content-Type', type)
            res.end(source)
          })
        }
        return
      }
      server.middlewares.use(`/${SW_FILE}`, (req, res) => {
        res.setHeader('Content-Type', 'text/javascript')
        res.setHeader('Cache-Control', 'no-cache')
        res.end(renderServiceWorker())
      })
    },
    transformIndexHtml(html) {
      if (!isDemo) return undefined
      return {
        html: toDemoHtml(html),
        tags: [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex, nofollow' }, injectTo: 'head-prepend' }],
      }
    },
    generateBundle() {
      if (isDemo) {
        for (const [fileName, { source }] of Object.entries(demoFiles())) {
          this.emitFile({ type: 'asset', fileName, source })
        }
        return
      }
      if (emitServiceWorker) this.emitFile({ type: 'asset', fileName: SW_FILE, source: renderServiceWorker() })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Vitest loads this config too; unit tests don't touch Firebase, so skip the guard there.
  if (process.env.VITEST) return { plugins: [react()] }

  // Variables already set in the shell override the .env files, so they are checked too.
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const expectedProjectId = assertAppEnv({ mode, env })

  return {
    plugins: [react(), firebaseEnvPlugin(env)],
    define: {
      __EXPECTED_PROJECT_ID__: JSON.stringify(expectedProjectId),
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'firebase-firestore', test: /node_modules[\\/]@firebase[\\/]firestore[\\/]/ },
              { name: 'firebase-auth', test: /node_modules[\\/]@firebase[\\/]auth[\\/]/ },
              { name: 'firebase', test: /node_modules[\\/](firebase|@firebase)[\\/]/ },
              { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
              { name: 'icons', test: /node_modules[\\/]lucide-react[\\/]/ },
            ],
          },
        },
      },
    },
  }
})
