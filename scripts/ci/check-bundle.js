// Bundle-isolation check for a finished `vite build`.
//   node scripts/ci/check-bundle.js production   (after `npm run build`)
//   node scripts/ci/check-bundle.js demo         (after `npm run build:demo`)
// Fails if a build carries the other environment's Firebase identifiers, if a production build
// contains any demo-only code, assets or no-index markers, or if a demo build is missing them.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROJECTS } from '../../config/envGuard.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dist = path.join(root, 'dist');
const target = process.argv[2];
if (!['production', 'demo'].includes(target)) {
  console.error('Usage: node scripts/ci/check-bundle.js <production|demo>');
  process.exit(2);
}
const other = target === 'production' ? 'demo' : 'production';

const readEnv = (name) => Object.fromEntries(
  readFileSync(path.join(root, `.env.${name}`), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*(VITE_[A-Z_]+)\s*=\s*(.*)\s*$/))
    .filter(Boolean)
    .map(([, key, value]) => [key, value]),
);

// Identifiers that must never appear in the other environment's build.
const identifiers = (env) => [
  env.VITE_FIREBASE_PROJECT_ID,
  env.VITE_FIREBASE_API_KEY,
  env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  env.VITE_FIREBASE_APP_ID,
  env.VITE_FIREBASE_VAPID_KEY,
].filter((value) => value && value.length >= 6 && !/^set-in-/.test(value));

const ownEnv = readEnv(target);
const otherEnv = readEnv(other);

if (!existsSync(dist)) {
  console.error('dist/ not found. Run the build first.');
  process.exit(2);
}

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else files.push(full);
  }
};
walk(dist);
const textFiles = files.filter((file) => /\.(js|css|html|json|webmanifest|txt|map)$/.test(file));
const rel = (file) => path.relative(dist, file).split(path.sep).join('/');
const contains = (needle) => textFiles.filter((file) => readFileSync(file, 'utf8').includes(needle)).map(rel);
const exists = (file) => existsSync(path.join(dist, file));
const indexHtml = readFileSync(path.join(dist, 'index.html'), 'utf8');

const failures = [];
const expect = (ok, message) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${message}`);
  if (!ok) failures.push(message);
};

// 1. Project isolation, both directions.
expect(ownEnv.VITE_FIREBASE_PROJECT_ID === PROJECTS[target], `.env.${target} uses project ${PROJECTS[target]}`);
expect(contains(ownEnv.VITE_FIREBASE_PROJECT_ID).length > 0, `${target} build contains its own project ID`);
for (const value of identifiers(otherEnv)) {
  const hits = contains(value);
  expect(hits.length === 0, `${target} build has no ${other} identifier ${value.slice(0, 6)}…${hits.length ? ` (found in ${hits.join(', ')})` : ''}`);
}

// 2. Demo-only code, assets and markers.
const DEMO_STRINGS = ['demoSignIn', 'resetDemoData', 'Demo access code', 'Demo environment', 'NOT A REAL INVOICE', 'SAMPLE BANK DETAILS', 'Smart Aide DEMO', 'Simulated sends', 'demoOutbox', 'Demo GPS: simulated at job site', 'Demo GPS requires mapped fictional job coordinates.'];
const DEMO_FILES = ['robots.txt', 'demo.webmanifest', 'demo-favicon.png', 'icons/demo-icon-192.png', 'icons/demo-icon-512.png'];
const NOINDEX_META = /<meta name="robots" content="noindex, nofollow"/;

if (target === 'production') {
  for (const needle of DEMO_STRINGS) {
    const hits = contains(needle);
    expect(hits.length === 0, `production build has no demo text "${needle}"${hits.length ? ` (found in ${hits.join(', ')})` : ''}`);
  }
  for (const file of DEMO_FILES) expect(!exists(file), `production build does not ship ${file}`);
  expect(!NOINDEX_META.test(indexHtml), 'production index.html has no noindex meta tag');
  expect(indexHtml.includes('href="/manifest.webmanifest"'), 'production index.html links the production manifest');
  expect(exists('firebase-messaging-sw.js') && readFileSync(path.join(dist, 'firebase-messaging-sw.js'), 'utf8').includes(`"projectId": "${PROJECTS.production}"`),
    'production build ships the messaging service worker with the production config');
} else {
  for (const file of DEMO_FILES) expect(exists(file), `demo build ships ${file}`);
  expect(exists('robots.txt') && /Disallow:\s*\/\s*$/m.test(readFileSync(path.join(dist, 'robots.txt'), 'utf8')), 'demo robots.txt disallows everything');
  expect(NOINDEX_META.test(indexHtml), 'demo index.html has the noindex meta tag');
  expect(indexHtml.includes('href="/demo.webmanifest"') && indexHtml.includes('href="/demo-favicon.png"'), 'demo index.html links the demo manifest and favicon');
  expect(exists('demo.webmanifest') && JSON.parse(readFileSync(path.join(dist, 'demo.webmanifest'), 'utf8')).name === 'SV Smart Aide DEMO', 'demo manifest is named "SV Smart Aide DEMO"');
  expect(!exists('firebase-messaging-sw.js'), 'demo build ships no messaging service worker');
  for (const needle of ['demoSignIn', 'Demo environment', 'NOT A REAL INVOICE', 'Simulated sends', 'Demo GPS: simulated at job site', 'Demo GPS requires mapped fictional job coordinates.']) {
    expect(contains(needle).length > 0, `demo build contains "${needle}"`);
  }
}

console.log(failures.length ? `\n${failures.length} bundle check(s) failed for the ${target} build.` : `\nAll bundle checks passed for the ${target} build.`);
process.exit(failures.length ? 1 : 0);
