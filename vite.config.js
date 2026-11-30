import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { assertAppEnv } from './config/envGuard.js'

const SW_TEMPLATE = fileURLToPath(new URL('./src/sw/firebase-messaging-sw.template.js', import.meta.url))
const SW_FILE = 'firebase-messaging-sw.js'

const ROBOTS_DISALLOW_ALL = 'User-agent: *\nDisallow: /\n'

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
        server.middlewares.use('/robots.txt', (req, res) => {
          res.setHeader('Content-Type', 'text/plain')
          res.end(ROBOTS_DISALLOW_ALL)
        })
        return
      }
      server.middlewares.use(`/${SW_FILE}`, (req, res) => {
        res.setHeader('Content-Type', 'text/javascript')
        res.setHeader('Cache-Control', 'no-cache')
        res.end(renderServiceWorker())
      })
    },
    transformIndexHtml() {
      if (!isDemo) return undefined
      return [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex, nofollow' }, injectTo: 'head-prepend' }]
    },
    generateBundle() {
      if (isDemo) {
        this.emitFile({ type: 'asset', fileName: 'robots.txt', source: ROBOTS_DISALLOW_ALL })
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
