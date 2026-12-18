// Demo end-to-end flows against the Firebase emulators under the demo project ID: access-code
// lockout, persona sign-in, bootstrap seed (no triggers fire for seed writes), seeded photos and
// attachments, photo-delete permissions, the simulated sends log, tenant isolation and reset.
// Run with: npm run test:e2e:demo
import { createRequire } from 'node:module';
import path from 'node:path';

const [repo, ACCESS_CODE] = process.argv.slice(2);
const PROJECT = 'sv-smart-aide-demo';

// Safety: this script uses the real demo project ID, so it must only ever talk to emulators.
for (const name of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST']) {
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(process.env[name] || '')) {
    console.error(`Refusing to run: ${name} is not a local emulator (${process.env[name]})`);
    process.exit(2);
  }
}

const require = createRequire(path.join(repo, 'functions', 'package.json'));
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
initializeApp({ projectId: PROJECT });
const db = getFirestore();
const auth = getAuth();

const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1`;
const AUTH_URL = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

const call = async (fn, data, idToken) => {
  const res = await fetch(`${FN}/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
    body: JSON.stringify({ data }),
  });
  return res.json();
};
const idTokenFor = async (customToken) => {
  const res = await fetch(AUTH_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: customToken, returnSecureToken: true }) });
  return (await res.json()).idToken;
};
const claimsOf = (idToken) => JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString());
const count = async (name) => (await db.collection(name).get()).size;

// 1. Request validation and lockout
const bad = await call('demoSignIn', { accessCode: ACCESS_CODE, uid: 'demo-admin' });
check('extra fields are rejected', bad.error?.status === 'INVALID_ARGUMENT', bad.error?.message);
const unknown = await call('demoSignIn', { accessCode: ACCESS_CODE, persona: 'superuser' });
check('unknown persona is rejected', unknown.error?.status === 'INVALID_ARGUMENT', unknown.error?.message);
let wrong;
for (let i = 0; i < 5; i += 1) wrong = await call('demoSignIn', { accessCode: 'wrong-code' });
check('wrong code is refused', wrong.error?.status === 'PERMISSION_DENIED', wrong.error?.message);
const locked = await call('demoSignIn', { accessCode: ACCESS_CODE });
check('sixth attempt is locked out, even with the right code', locked.error?.status === 'RESOURCE_EXHAUSTED', locked.error?.message);
check('nothing was seeded while locked out', (await count('jobs')) === 0);
await db.recursiveDelete(db.collection('demoAccessLimits'));

// 2. Correct code: persona list + bootstrap seed
const bootstrapStart = Date.now();
const unlocked = await call('demoSignIn', { accessCode: ACCESS_CODE });
const bootstrapMs = Date.now() - bootstrapStart;
check('correct code returns the 8 personas', unlocked.result?.personas?.length === 8, unlocked.result?.personas?.map((p) => p.key).join(','));
check('persona list exposes no uid or email', unlocked.result?.personas?.every((p) => !('uid' in p) && !('email' in p)));
const seededCounts = {
  jobs: await count('jobs'), parts: await count('parts'), users: await count('users'), technicians: await count('technicians'),
  quotes: await count('quotes'), maintenanceContracts: await count('maintenanceContracts'), rescheduleRequests: await count('rescheduleRequests'), reviews: await count('reviews'),
};
check('bootstrap seeded the full dataset', JSON.stringify(seededCounts) === JSON.stringify({ jobs: 26, parts: 6, users: 8, technicians: 3, quotes: 3, maintenanceContracts: 2, rescheduleRequests: 3, reviews: 3 }), `${JSON.stringify(seededCounts)} in ${bootstrapMs} ms`);
const groupCount = async (name) => (await db.collectionGroup(name).get()).size;
check('seeded photos, attachments and chat messages', (await groupCount('photos')) === 9 && (await groupCount('files')) === 2 && (await groupCount('messages')) === 4 && (await groupCount('clientMessages')) === 7);

// Storage: 11 objects, served through the same token URLs the app stores.
const STORAGE_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
const photo06 = (await db.doc('jobs/demo-job-06/photos/before-seed-1').get()).data();
const bucketName = decodeURIComponent(photo06.url.match(/\/v0\/b\/([^/]+)\/o\//)[1]);
const listObjects = async (prefix = 'jobs/') => (await (await fetch(`http://${STORAGE_HOST}/v0/b/${bucketName}/o?prefix=${prefix}`, { headers: { Authorization: 'Bearer owner' } })).json()).items || [];
const objects = await listObjects();
check('11 media objects uploaded under jobs/{jobId}/', objects.length === 11 && objects.every((o) => /^jobs\/demo-job-\d+\/[\w.-]+$/.test(o.name)), objects.map((o) => o.name.split('/').slice(1).join('/')).slice(0, 4).join(', '));
const photoRes = await fetch(photo06.url);
const photoBytes = Buffer.from(await photoRes.arrayBuffer());
check('seeded photo URL serves the JPEG', photoRes.status === 200 && photoBytes[0] === 0xff && photoBytes[1] === 0xd8 && photoBytes.length <= 80 * 1024, `${photoRes.status}, ${photoBytes.length} bytes`);
const file04 = (await db.doc('jobs/demo-job-04/files/file-seed-1').get()).data();
const fileRes = await fetch(file04.url);
check('seeded attachment URL serves the PDF with its size recorded', fileRes.status === 200 && (await fileRes.text()).startsWith('%PDF-') && file04.size > 0, `${file04.name}, ${file04.size} bytes`);
const job06 = (await db.doc('jobs/demo-job-06').get()).data();
check('On Site job has only a before photo (checkout gate)', job06.status === 'On Site' && job06.photoCounts?.before === 1 && job06.photoCounts?.after === 0 && job06.assignedTechEmail === 'tech@sv-demo.example');
const bank = (await db.doc('invoiceBilling/invoice_details').get()).data();
check('invoice bank details are all-zero placeholders', bank?.routing_number === '000000000' && bank?.account_number === '0000000000');

await sleep(15000);
const pending = (await db.collection('jobs').where('status', '==', 'Pending').get()).docs.map((d) => d.data());
check('auto-assignment suppressed for seeded pending jobs', pending.length === 4 && pending.every((j) => !j.assignedTechEmail));
const job04 = (await db.doc('jobs/demo-job-04').get()).data();
check('seeded chat did not overwrite last-message fields', job04.lastMessageBy === 'consultant@sv-demo.example');
check('no audit entries for seed writes', (await count('auditLog')) === 0);
check('no simulated notifications for seed writes', (await count('demoOutbox')) === 0);
const cat6a = (await db.doc('parts/demo-part-cat6a').get()).data();
check('part stock untouched by seeded consumables', cat6a?.onHand === 6);

// 3. Persona sign-in tokens
const clientToken = await idTokenFor((await call('demoSignIn', { accessCode: ACCESS_CODE, persona: 'client' })).result?.token);
const clientClaims = clientToken ? claimsOf(clientToken) : {};
check('client persona signs in with role, email and verified email', clientClaims.role === 'client' && clientClaims.email === 'client@sv-demo.example' && clientClaims.email_verified === true);
const adminToken = await idTokenFor((await call('demoSignIn', { accessCode: ACCESS_CODE, persona: 'admin' })).result?.token);
check('admin persona signs in with the admin role', adminToken && claimsOf(adminToken).role === 'admin');
check('tokens carry the persona key', clientClaims.demoPersona === 'client' && claimsOf(adminToken).demoPersona === 'admin');

// Simulate a persona added after the last reset: its account and profile don't exist yet.
await auth.deleteUser('demo-client-sample');
await db.doc('users/demo-client-sample').delete();
const sampleToken = await idTokenFor((await call('demoSignIn', { accessCode: ACCESS_CODE, persona: 'clientSample' })).result?.token);
const sampleClaims = sampleToken ? claimsOf(sampleToken) : {};
check('second client signs in as its own client account, even if missing since the last reset', sampleClaims.role === 'client' && sampleClaims.email === 'ops@sample-ridge.example' && sampleClaims.demoPersona === 'clientSample' && sampleClaims.email_verified === true);
check('missing persona profile was recreated', (await db.doc('users/demo-client-sample').get()).data()?.role === 'client');
const readJob = (token, id) => fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents/jobs/${id}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.status);
const [ownSample, otherSample, ownExample, otherExample] = await Promise.all([
  readJob(sampleToken, 'demo-job-09'), readJob(sampleToken, 'demo-job-08'), readJob(clientToken, 'demo-job-08'), readJob(clientToken, 'demo-job-09'),
]);
check('each client reads only its own company\'s jobs (security rules)', ownSample === 200 && otherSample === 403 && ownExample === 200 && otherExample === 403, `sample own/other ${ownSample}/${otherSample}, example own/other ${ownExample}/${otherExample}`);

// Seeded invoices: saved PDFs for every signed-off job, downloadable by the job's own client.
const invoiceObjects = await listObjects('invoices/');
const invoicedJobs = (await db.collection('jobs').where('invoiceSent', '==', true).get()).docs.filter((d) => d.data().adminSignedOff);
check('a saved invoice PDF exists for every signed-off, invoiced job', invoiceObjects.length === 11 && invoicedJobs.length === 11 && invoicedJobs.every((d) => d.data().invoicePdfPath === `invoices/${d.id}.pdf`), `${invoiceObjects.length} PDFs, ${invoicedJobs.length} invoiced jobs`);
const pdfText = (result) => Buffer.from(result?.base64 || '', 'base64').toString('latin1');
const ownInvoice = await call('getInvoicePdf', { jobId: 'demo-job-08' }, clientToken);
check('Example Compute client downloads its seeded invoice (watermarked, fictional bank details)', pdfText(ownInvoice.result).startsWith('%PDF-') && pdfText(ownInvoice.result).includes('DEMO \x97 NOT A REAL INVOICE') && pdfText(ownInvoice.result).includes('(000000000)'), ownInvoice.error?.message || `${pdfText(ownInvoice.result).length} bytes`);
const sampleOwnInvoice = await call('getInvoicePdf', { jobId: 'demo-job-09' }, sampleToken);
const sampleOtherInvoice = await call('getInvoicePdf', { jobId: 'demo-job-08' }, sampleToken);
check('Sample Ridge client downloads its own invoice but not Example Compute\'s', pdfText(sampleOwnInvoice.result).startsWith('%PDF-') && sampleOtherInvoice.error?.status === 'PERMISSION_DENIED', sampleOtherInvoice.error?.message);

// Field jobs start with "Allow check-in from anywhere" so check-in/out works away from the fictional sites.
const fieldJobs = (await db.collection('jobs').where('status', 'in', ['Assigned', 'Dispatched', 'En Route', 'On Site']).get()).docs;
check('every seeded field job allows check-in from anywhere', fieldJobs.length >= 8 && fieldJobs.every((d) => d.data().geofenceOverride === true), `${fieldJobs.length} field jobs`);

// 3b. Seeded photo deletion under the production rules: the client who owns the job cannot
// delete it, the assigned Technician can (both the Storage object and the Firestore doc).
const techToken = await idTokenFor((await call('demoSignIn', { accessCode: ACCESS_CODE, persona: 'tech' })).result?.token);
const PHOTO_PATH = 'jobs/demo-job-06/before-seed-1.jpg';
const deleteObject = (token) => fetch(`http://${STORAGE_HOST}/v0/b/${bucketName}/o/${encodeURIComponent(PHOTO_PATH)}`, { method: 'DELETE', headers: { Authorization: `Firebase ${token}` } }).then((r) => r.status);
const deletePhotoDoc = (token) => fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents/jobs/demo-job-06/photos/before-seed-1`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).then((r) => r.status);
const clientObjectDelete = await deleteObject(sampleToken);
const clientDocDelete = await deletePhotoDoc(sampleToken);
check('client cannot delete a seeded photo (Storage and Firestore rules)', clientObjectDelete === 403 && clientDocDelete === 403, `storage ${clientObjectDelete}, firestore ${clientDocDelete}`);
const techObjectDelete = await deleteObject(techToken);
const techDocDelete = await deletePhotoDoc(techToken);
check('assigned Technician can delete a seeded photo (Storage and Firestore rules)', techObjectDelete === 204 && techDocDelete === 200, `storage ${techObjectDelete}, firestore ${techDocDelete}`);
check('photo is gone', !(await db.doc('jobs/demo-job-06/photos/before-seed-1').get()).exists && (await listObjects()).length === 10);

// 4. Normal demo activity still runs triggers
await db.collection('jobs').doc('extra-job').set({
  client: 'Walk-in (Demo)', clientEmail: 'walkin@sv-demo.example', status: 'Pending', createdByRole: 'client',
  lat: 37.39, lng: -121.96, billingMigrated: true, invoiceSent: false, clientSignedOff: false, task: 'Extra', createdAt: new Date(),
});
await auth.createUser({ uid: 'extra-user', email: 'extra@sv-demo.example' });
await db.doc('parts/demo-part-cat6a').update({ onHand: 1 });
let extra;
for (let i = 0; i < 60; i += 1) { extra = (await db.doc('jobs/extra-job').get()).data(); if (extra?.assignedTechEmail) break; await sleep(1000); }
check('jobs created during the demo are still auto-assigned', Boolean(extra?.assignedTechEmail), extra?.assignedTechEmail);

// 4b. Simulated sends log: staff status changes on two jobs, one whose client has an app
// account (Example Compute) and one whose client is only an email address (Placeholder Colo).
await db.doc('jobs/demo-job-03').update({ status: 'Dispatched', statusUpdatedByRole: 'admin' });
await db.doc('jobs/demo-job-15').update({ status: 'Dispatched', statusUpdatedByRole: 'admin' });
let logged = [];
for (let i = 0; i < 90; i += 1) {
  logged = (await db.collection('demoOutbox').get()).docs.map((d) => d.data());
  const emails = logged.filter((e) => e.channel === 'email' && e.summary.startsWith('Dispatched'));
  const pushes = logged.filter((e) => e.channel === 'push' && e.summary.includes('Job update: Dispatched'));
  if (emails.length >= 2 && pushes.length >= 2) break;
  await sleep(1000);
}
const emailTo = (address) => logged.find((e) => e.channel === 'email' && e.recipients?.some((r) => r.email === address));
// demo-job-03 was requested by Taylor, Example Compute's team member, so its status email goes to Taylor
const toClient = emailTo('taylor@example-compute.example');
check('logged email shows the client persona by name and address', toClient?.recipients?.[0]?.name === 'Taylor Example (Demo)' && toClient?.recipientUids?.includes('demo-client-team-member') && Boolean(toClient?.createdAt), JSON.stringify(toClient?.recipients));
const toNoc = emailTo('noc@placeholder-colo.example');
check('logged email keeps a recipient with no app account', toNoc?.recipients?.[0]?.name === '' && toNoc?.recipientUids?.length === 0, JSON.stringify(toNoc?.recipients));
const pushToTech = logged.find((e) => e.channel === 'push' && e.summary.includes('Job update: Dispatched') && e.recipients?.some((r) => r.email === 'consultant@sv-demo.example'));
check('logged push names the assigned technician', pushToTech?.recipients?.[0]?.name === 'Morgan Consultant (Demo)', JSON.stringify(pushToTech?.recipients));
check('every log entry has a channel, summary, timestamp and recipients', logged.length > 0 && logged.every((e) => e.channel && e.summary && e.createdAt && Array.isArray(e.recipients)), `${logged.length} entries`);

// 5. Persona protection and reset permissions
const del = await call('deleteStaffAccount', { uid: 'demo-tech' }, adminToken);
check('demo persona accounts cannot be deleted', del.error?.status === 'FAILED_PRECONDITION', del.error?.message);
const clientReset = await call('resetDemoData', {}, clientToken);
check('non-admins cannot reset', clientReset.error?.status === 'PERMISSION_DENIED', clientReset.error?.message);

// 6. Admin reset restores the canonical data
const auditBefore = await count('auditLog');
const reset = await call('resetDemoData', {}, adminToken);
check('admin reset succeeds well within the 540 s timeout', reset.result?.jobs === 26 && reset.result?.uploads === 11 && reset.result?.invoices === 11 && reset.result?.durationMs < 60000, JSON.stringify(reset.result || reset.error));
check('reset restored the 11 saved invoices', (await listObjects('invoices/')).length === 11);
check('reset cleared the simulated sends log', (await count('demoOutbox')) === 0);
check('reset restored the deleted photo and media',(await db.doc('jobs/demo-job-06/photos/before-seed-1').get()).exists && (await listObjects()).length === 11);
check('demo-created job removed', !(await db.doc('jobs/extra-job').get()).exists);
check('demo-created account removed', await auth.getUser('extra-user').then(() => false, () => true));
check('persona accounts kept', await auth.getUser('demo-admin').then((u) => u.customClaims?.role === 'admin', () => false));
check('part stock restored', (await db.doc('parts/demo-part-cat6a').get()).data()?.onHand === 6);
await sleep(15000);
const auditAfter = (await db.collection('auditLog').get()).docs.map((d) => d.data());
check('reset deletes and re-seed left no audit entries', auditAfter.length === 0, `before reset: ${auditBefore}; after: ${JSON.stringify(auditAfter.map(({ jobId, action, createdAt }) => ({ jobId, action, at: createdAt?.toDate?.().toISOString() })))}`);
const pendingAfter = (await db.collection('jobs').where('status', '==', 'Pending').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
const resetLock = (await db.doc('systemMetadata/demoReset').get()).data();
check('pending jobs still unassigned after reset', pendingAfter.length === 4 && pendingAfter.every((j) => !j.assignedTechEmail), `${pendingAfter.length} pending: ${pendingAfter.map((j) => `${j.id}:${j.assignedTechEmail || '-'}`).join(', ')}; statuses ${JSON.stringify(Object.fromEntries((await db.collection('jobs').get()).docs.map((d) => [d.id, d.data().status]).filter(([id]) => ['demo-job-01', 'demo-job-02', 'demo-job-12', 'demo-job-13'].includes(id))))}; lock ${resetLock?.startedAt?.toDate?.().toISOString()}..${resetLock?.finishedAt?.toDate?.().toISOString()}`);
const lock = (await db.doc('systemMetadata/demoReset').get()).data();
check('reset lock released with a timestamp', lock?.inProgress === false && Boolean(lock?.lastResetAt) && !lock?.lastError);

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
