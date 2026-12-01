// Which Firebase project these functions are running in, and what that allows.
// Real outbound sends (email, push, payments, SMS, external fetches) happen only in a
// project on LIVE_PROJECTS. Everything else, including the demo project, the emulator
// and any project added later, is simulated. This fails closed.
const LIVE_PROJECTS = Object.freeze(['smart-hands-live']);
const DEMO_PROJECT = 'sv-smart-aide-demo';

function currentProjectId(env = process.env) {
  if (env.GCLOUD_PROJECT) return env.GCLOUD_PROJECT;
  try {
    return JSON.parse(env.FIREBASE_CONFIG || '{}').projectId || '';
  } catch {
    return '';
  }
}

// The emulator never sends for real, even when started against the production project ID.
function isLive(env = process.env) {
  if (env.FUNCTIONS_EMULATOR === 'true') return false;
  return LIVE_PROJECTS.includes(currentProjectId(env));
}

function isDemo(env = process.env) {
  return currentProjectId(env) === DEMO_PROJECT;
}

// Public web address of the app in each project, for links in emails and notifications.
const APP_URLS = Object.freeze({
  'smart-hands-live': 'https://smart-hands-live.web.app',
  [DEMO_PROJECT]: 'https://demo.smarth.tech',
});
const EMULATOR_APP_URL = 'http://localhost:5173';

function appUrl(env = process.env) {
  if (env.FUNCTIONS_EMULATOR === 'true') return EMULATOR_APP_URL;
  return APP_URLS[currentProjectId(env)] || APP_URLS['smart-hands-live'];
}

module.exports = { LIVE_PROJECTS, DEMO_PROJECT, APP_URLS, currentProjectId, isLive, isDemo, appUrl };
