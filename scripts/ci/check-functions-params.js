// Checks what functions/index.js declares when the Firebase CLI analyses it for each project.
// The CLI requires a Secret Manager value for every declared secret (and stops a non-interactive
// deploy without one), so production must never declare a demo-only secret such as
// DEMO_ACCESS_CODE, and demo-only functions must only be exported for the demo project.
//   node scripts/ci/check-functions-params.js     (needs functions/node_modules: npm ci --prefix functions)
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Secrets that must exist in BOTH projects' Secret Manager (demo holds placeholder values).
const SHARED_SECRETS = [
  'EMAILJS_INVOICE_TEMPLATE_ID', 'EMAILJS_PRIVATE_KEY', 'EMAILJS_PUBLIC_KEY', 'EMAILJS_SERVICE_ID',
  'EMAILJS_STATUS_TEMPLATE_ID', 'GOOGLE_PLACES_API_KEY', 'GOOGLE_PLACE_ID', 'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET', 'TURNSTILE_SECRET_KEY',
];
const DEMO_ONLY_SECRETS = ['DEMO_ACCESS_CODE'];
const DEMO_ONLY_FUNCTIONS = ['demoSignIn', 'nightlyDemoReset', 'resetDemoData'];

const EXPECTED = {
  'smart-hands-live': { secrets: SHARED_SECRETS, demoFunctions: [] },
  'sv-smart-aide-demo': { secrets: [...SHARED_SECRETS, ...DEMO_ONLY_SECRETS], demoFunctions: DEMO_ONLY_FUNCTIONS },
};

// Load the functions source the way discovery does (GCLOUD_PROJECT set), in a fresh process per
// project, and report the declared params and exported function names.
const probe = `
  const declared = Symbol.for('firebase-functions:params:declaredParams');
  const fns = require(${JSON.stringify(path.join(root, 'functions', 'index.js'))});
  const params = globalThis[declared] || [];
  process.stdout.write(JSON.stringify({
    secrets: params.filter((p) => p.constructor && p.constructor.name === 'SecretParam').map((p) => p.name).sort(),
    otherParams: params.filter((p) => !(p.constructor && p.constructor.name === 'SecretParam')).map((p) => p.name).sort(),
    exports: Object.keys(fns).sort(),
  }));
`;

let failures = 0;
const expect = (ok, message) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${message}`);
  if (!ok) failures += 1;
};

for (const [project, expected] of Object.entries(EXPECTED)) {
  const env = { ...process.env, GCLOUD_PROJECT: project, FIREBASE_CONFIG: JSON.stringify({ projectId: project }) };
  delete env.FUNCTIONS_EMULATOR;
  const result = JSON.parse(execFileSync(process.execPath, ['-e', probe], { cwd: root, env, encoding: 'utf8' }));
  const want = [...expected.secrets].sort();
  console.log(`\n${project}: ${result.exports.length} functions, secrets ${result.secrets.join(', ')}`);
  expect(JSON.stringify(result.secrets) === JSON.stringify(want),
    `${project} declares exactly its secrets${JSON.stringify(result.secrets) === JSON.stringify(want) ? '' : ` (missing: ${want.filter((s) => !result.secrets.includes(s)).join(', ') || 'none'}; unexpected: ${result.secrets.filter((s) => !want.includes(s)).join(', ') || 'none'})`}`);
  expect(result.otherParams.length === 0, `${project} declares no other params${result.otherParams.length ? ` (found ${result.otherParams.join(', ')})` : ''}`);
  const demoExports = result.exports.filter((name) => DEMO_ONLY_FUNCTIONS.includes(name));
  expect(JSON.stringify(demoExports) === JSON.stringify(expected.demoFunctions), `${project} exports demo-only functions: ${demoExports.join(', ') || 'none'}`);
}

console.log(failures ? `\n${failures} functions declaration check(s) failed. A new secret must be set in both projects before deploying; a demo-only secret must be declared inside the isDemo() block.` : '\nFunctions declarations match each project.');
process.exit(failures ? 1 : 0);
