// Single source of truth for which Firebase project each app environment may use.
// Imported by vite.config.js at build time; never imported by app code, so a demo
// bundle never contains the production project ID (and vice versa).
export const PROJECTS = Object.freeze({
  production: 'smart-hands-live',
  demo: 'sv-smart-aide-demo',
});

export const REQUIRED_FIREBASE_VARS = Object.freeze([
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
]);

// Vite modes that are tied to one app environment. Other modes (e.g. development)
// may use either environment, as long as the project ID matches it.
const MODE_ENV = Object.freeze({ production: 'production', demo: 'demo' });

/**
 * Throws unless the build mode, VITE_APP_ENV and Firebase project ID agree.
 * Returns the project ID the build is allowed to use.
 */
export function assertAppEnv({ mode, env }) {
  const appEnv = env.VITE_APP_ENV;
  if (!Object.hasOwn(PROJECTS, appEnv ?? '')) {
    throw new Error(
      `VITE_APP_ENV must be one of: ${Object.keys(PROJECTS).join(', ')} (got "${appEnv ?? ''}" in mode "${mode}").`
    );
  }

  if (Object.hasOwn(MODE_ENV, mode) && MODE_ENV[mode] !== appEnv) {
    throw new Error(`Vite mode "${mode}" must build with VITE_APP_ENV=${MODE_ENV[mode]} (got "${appEnv}").`);
  }

  const missing = REQUIRED_FIREBASE_VARS.filter((name) => !String(env[name] ?? '').trim());
  if (missing.length) {
    throw new Error(`Missing Firebase settings for VITE_APP_ENV=${appEnv}: ${missing.join(', ')}.`);
  }

  const expectedProjectId = PROJECTS[appEnv];
  if (env.VITE_FIREBASE_PROJECT_ID !== expectedProjectId) {
    throw new Error(
      `VITE_APP_ENV=${appEnv} must use Firebase project "${expectedProjectId}" (got "${env.VITE_FIREBASE_PROJECT_ID}").`
    );
  }

  return expectedProjectId;
}
