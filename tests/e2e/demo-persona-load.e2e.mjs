// Loads every demo persona with the same Firestore listeners the app attaches (src/hooks/useJobs.js)
// against the real security rules, on a fresh demo and after a reset, and checks that no listener
// error would raise "Unable to load job billing data." (also across persona switches and resets).
// Run with: npm run test:e2e:demo
import { createRequire } from 'node:module';
import path from 'node:path';

const [repo, ACCESS_CODE] = process.argv.slice(2);
const PROJECT = 'sv-smart-aide-demo';
for (const name of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST']) {
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(process.env[name] || '')) {
    console.error(`Refusing to run: ${name} is not a local emulator (${process.env[name]})`);
    process.exit(2);
  }
}

const require = createRequire(path.join(repo, 'package.json'));
// The app's own rule for when a billing listener error raises "Unable to load job billing data."
const { pathToFileURL } = await import('node:url');
const { billingErrorShowsBanner } = await import(pathToFileURL(path.join(repo, 'src/lib/listenerErrors.js')).href);
const { initializeApp, deleteApp } = require('firebase/app');
const { getAuth, connectAuthEmulator, signInWithCustomToken, signOut } = require('firebase/auth');
const {
  getFirestore, connectFirestoreEmulator, collection, doc, onSnapshot, query, where, orderBy, limit, getCountFromServer,
} = require('firebase/firestore');

const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const callable = async (fn, data, idToken) => (await fetch(`${FN}/${fn}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
  body: JSON.stringify({ data }),
})).json();
const tokenFor = async (persona) => (await callable('demoSignIn', { accessCode: ACCESS_CODE, persona })).result?.token;

const PERSONAS = { admin: 'admin', adminAssistant: 'adminAssistant', tech: 'tech', seniorConsultant: 'seniorConsultant', client: 'client', clientTeamManager: 'client', clientTeamMember: 'client', clientSample: 'client' };
const EMAILS = { admin: 'admin@sv-demo.example', adminAssistant: 'assistant@sv-demo.example', tech: 'tech@sv-demo.example', seniorConsultant: 'consultant@sv-demo.example', client: 'client@sv-demo.example', clientTeamManager: 'jamie@example-compute.example', clientTeamMember: 'taylor@example-compute.example', clientSample: 'ops@sample-ridge.example' };
const COMPANIES = { client: 'demo-company-example', clientTeamManager: 'demo-company-example', clientTeamMember: 'demo-company-example', clientSample: 'demo-company-sample' };
// Team members don't see money, so the app attaches no billing listeners for them
const TEAM_MEMBERS = ['clientTeamMember'];
const isField = (role) => role === 'tech' || role === 'seniorConsultant';

let appCount = 0;
function newClient() {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT, authDomain: `${PROJECT}.firebaseapp.com` }, `client-${appCount += 1}`);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  const db = getFirestore(app);
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  connectFirestoreEmulator(db, host, Number(port));
  return { app, auth, db };
}

// Mirrors useJobs: open jobs, completed count + completed panel, and per-job details for every
// open job (as if all cards were expanded) plus the completed panel's jobs.
async function attachLikeApp(db, personaKey) {
  const role = PERSONAS[personaKey];
  const email = EMAILS[personaKey];
  const errors = [];
  const unsubs = [];
  const fail = (label) => (error) => errors.push({ label, code: error.code });
  const completedScope = isField(role)
    ? [where('assignedTechEmail', '==', email), where('billingMigrated', '==', true), where('status', '==', 'Completed')]
    : role === 'client' ? [where('companyId', '==', COMPANIES[personaKey]), where('status', '==', 'Completed')] : [where('status', '==', 'Completed')];
  let openQuery;
  if (role === 'admin') openQuery = query(collection(db, 'jobs'), where('status', '!=', 'Completed'));
  else if (role === 'adminAssistant') openQuery = query(collection(db, 'jobs'), where('billingMigrated', '==', true), where('status', '!=', 'Completed'));
  else if (isField(role)) openQuery = query(collection(db, 'jobs'), where('assignedTechEmail', '==', email), where('billingMigrated', '==', true), where('status', '!=', 'Completed'));
  else openQuery = query(collection(db, 'jobs'), where('companyId', '==', COMPANIES[personaKey]), where('status', '!=', 'Completed'));

  const openIds = await new Promise((resolve) => {
    unsubs.push(onSnapshot(openQuery, (snap) => resolve(snap.docs.map((d) => d.id)), (e) => { fail('open jobs')(e); resolve([]); }));
  });
  let completedIds = [];
  if (role !== 'adminAssistant') {
    await getCountFromServer(query(collection(db, 'jobs'), ...completedScope)).catch(fail('completed count'));
    completedIds = await new Promise((resolve) => {
      unsubs.push(onSnapshot(query(collection(db, 'jobs'), ...completedScope, orderBy('createdAt', 'desc'), limit(10)),
        (snap) => resolve(snap.docs.map((d) => d.id)), (e) => { fail('completed jobs')(e); resolve([]); }));
    });
  }
  const detailIds = [...new Set([...openIds, ...completedIds])];
  const hasBilling = role === 'admin' || (role === 'client' && !TEAM_MEMBERS.includes(personaKey));
  for (const jobId of detailIds) {
    unsubs.push(onSnapshot(collection(db, 'jobs', jobId, 'consumables'), () => {}, fail(`consumables ${jobId}`)));
    if (hasBilling) {
      unsubs.push(onSnapshot(doc(db, 'jobBilling', jobId), () => {}, fail(`billing ${jobId}`)));
      unsubs.push(onSnapshot(collection(db, 'jobs', jobId, 'payments'), () => {}, fail(`payments ${jobId}`)));
    }
  }
  return { errors, detailIds, unsubscribe: () => unsubs.forEach((u) => u()) };
}

const summarize = (errors) => errors.map((e) => `${e.label}: ${e.code}`).join('; ');
const billingErrors = (errors) => errors.filter((e) => e.label.startsWith('billing'));
const bannerErrors = (errors) => billingErrors(errors).filter((e) => billingErrorShowsBanner({ code: e.code }));

// Bootstrap the demo data.
const unlocked = await callable('demoSignIn', { accessCode: ACCESS_CODE });
check('demo unlocked and seeded', unlocked.result?.personas?.length === 8);
await sleep(3000);

async function loadEveryPersona(label) {
  for (const key of Object.keys(PERSONAS)) {
    const client = newClient();
    await signInWithCustomToken(client.auth, await tokenFor(key));
    const view = await attachLikeApp(client.db, key);
    await sleep(1500);
    check(`${label}: ${key} loads with no listener errors and no billing banner`, view.errors.length === 0 && bannerErrors(view.errors).length === 0, `${view.detailIds.length} jobs with details${view.errors.length ? `; ${summarize(view.errors)}` : ''}`);
    view.unsubscribe();
    await signOut(client.auth);
    await deleteApp(client.app);
  }
}

// 1. Every persona, fresh session, initial load.
await loadEveryPersona('initial load');

// 2. Persona switch in one session, as the demo banner does: the previous persona's listeners
//    are still attached when the next persona signs in.
const session = newClient();
await signInWithCustomToken(session.auth, await tokenFor('admin'));
const adminView = await attachLikeApp(session.db, 'admin');
await sleep(1000);
await signOut(session.auth);
await signInWithCustomToken(session.auth, await tokenFor('client'));
await sleep(2500);
const switchBilling = billingErrors(adminView.errors);
console.log(`INFO  switch admin -> client: stale admin listeners saw ${adminView.errors.length} error(s): ${[...new Set(adminView.errors.map((e) => e.code))].join(', ') || 'none'}; billing ${switchBilling.length}`);
check('persona switch: stale billing listener errors do not raise the billing banner', switchBilling.length > 0 && bannerErrors(adminView.errors).length === 0, `${switchBilling.length} stale billing errors would each have raised the banner before the fix`);
adminView.unsubscribe();

// 3. Reset while a client's billing listeners are attached.
const clientView = await attachLikeApp(session.db, 'client');
await sleep(1000);
const adminToken = await (async () => {
  const res = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: await tokenFor('admin'), returnSecureToken: true }),
  });
  return (await res.json()).idToken;
})();
const reset = await callable('resetDemoData', {}, adminToken);
await sleep(3000);
const resetBilling = billingErrors(clientView.errors);
console.log(`INFO  reset while client listening: ${clientView.errors.length} listener error(s): ${summarize(clientView.errors) || 'none'}`);
check('reset: client billing listener errors do not raise the billing banner', reset.result?.jobs === 26 && bannerErrors(clientView.errors).length === 0, `${resetBilling.length} billing errors during the reset would each have raised the banner before the fix`);
clientView.unsubscribe();
await signOut(session.auth);
await deleteApp(session.app);

// 4. Every persona again, fresh sessions after the reset.
await loadEveryPersona('after reset');

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
