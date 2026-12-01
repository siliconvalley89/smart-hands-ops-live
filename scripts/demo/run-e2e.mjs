// Runs the demo end-to-end checks (tests/e2e/*.e2e.mjs) in the Firebase emulators.
//   npm run test:e2e:demo                      (all scripts)
//   npm run test:e2e:demo -- demo-flows        (scripts whose name contains "demo-flows")
// Requires functions/node_modules (cd functions && npm ci) and Java for the Firestore emulator.
// Uses the demo project ID so the demo-only functions load; every script refuses to run unless
// Firestore, Auth and Storage point at local emulators. Function secrets are placeholders written
// to functions/.secret.local for the run (an existing file is restored afterwards).
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const filter = process.argv[2] || '';
const scripts = readdirSync(path.join(root, 'tests', 'e2e'))
  .filter((name) => name.endsWith('.e2e.mjs') && name.includes(filter))
  .sort();
if (!scripts.length) {
  console.error(`No e2e scripts match "${filter}".`);
  process.exit(2);
}
if (!existsSync(path.join(root, 'functions', 'node_modules'))) {
  console.error('functions/node_modules is missing. Run: cd functions && npm ci');
  process.exit(2);
}

const SECRET_NAMES = [
  'EMAILJS_SERVICE_ID', 'EMAILJS_STATUS_TEMPLATE_ID', 'EMAILJS_PUBLIC_KEY', 'EMAILJS_PRIVATE_KEY', 'EMAILJS_INVOICE_TEMPLATE_ID',
  'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'TURNSTILE_SECRET_KEY', 'GOOGLE_PLACES_API_KEY', 'GOOGLE_PLACE_ID',
];
const secretFile = path.join(root, 'functions', '.secret.local');
const previousSecrets = existsSync(secretFile) ? readFileSync(secretFile) : null;
const accessCode = `e2e-${randomBytes(6).toString('hex')}`;
writeFileSync(secretFile, [...SECRET_NAMES.map((name) => `${name}=DEMO_DISABLED`), `DEMO_ACCESS_CODE=${accessCode}`].join('\n') + '\n');

let failed = 0;
try {
  for (const script of scripts) {
    console.log(`\n=== ${script}`);
    const command = `node "tests/e2e/${script}" "${root}" ${accessCode}`;
    const result = spawnSync('firebase', ['emulators:exec', '--only', 'functions,firestore,auth,storage', '--project', 'sv-smart-aide-demo', JSON.stringify(command)], {
      cwd: root,
      stdio: 'inherit',
      shell: true,
    });
    if (result.status !== 0) failed += 1;
  }
} finally {
  if (previousSecrets) writeFileSync(secretFile, previousSecrets);
  else rmSync(secretFile, { force: true });
}
console.log(failed ? `\n${failed} e2e script(s) failed.` : `\nAll ${scripts.length} e2e script(s) passed.`);
process.exit(failed ? 1 : 0);
