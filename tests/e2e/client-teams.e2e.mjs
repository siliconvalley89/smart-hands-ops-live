// Several people at one client company, each with their own login: shared jobs, manager and team
// member access, and a record of who did what. Uses the app's callables, triggers and security
// rules in the emulators. Run with: npm run test:e2e:demo -- client-teams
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

const server = createRequire(path.join(repo, 'functions', 'package.json'));
const web = createRequire(path.join(repo, 'package.json'));
server('firebase-admin/app').initializeApp({ projectId: PROJECT });
const db = server('firebase-admin/firestore').getFirestore();
const adminAuth = server('firebase-admin/auth').getAuth();
const { initializeApp } = web('firebase/app');
const { getAuth, connectAuthEmulator, signInWithCustomToken, signInWithEmailAndPassword } = web('firebase/auth');
const { getFirestore, connectFirestoreEmulator, collection, doc, getDocFromServer, getDocsFromServer, query, updateDoc, where } = web('firebase/firestore');
const { getFunctions, connectFunctionsEmulator, httpsCallable } = web('firebase/functions');

const results = [];
const check = (name, ok, detail = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (read, ok, timeoutMs = 30000) => {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (ok(value) || Date.now() > end) return value;
    await sleep(500);
  }
};
const denied = (promise) => promise.then(() => false, (err) => /permission-denied/.test(err.code));
const job = async (id) => (await db.doc(`jobs/${id}`).get()).data();
const audit = async (jobId, action) => (await db.collection('auditLog').where('jobId', '==', jobId).get()).docs.map((d) => d.data()).filter((entry) => entry.action === action);

function session(name) {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  const store = getFirestore(app);
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  connectFirestoreEmulator(store, host, Number(port));
  const functions = getFunctions(app);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  return { auth, store, call: (fn, data) => httpsCallable(functions, fn)(data).then((res) => res.data) };
}

const serviceTerms = server('./serviceTerms.json');
const quoteAcceptance = { quoteId: 'demo-quote-02', termsAccepted: true, termsVersion: serviceTerms.version };
const COMPANY = 'demo-company-example';
const COMPANY_NAME = 'Example Compute Co. (Demo)';
const PASSWORD = `pw-${Math.random().toString(36).slice(2)}`;

const admin = session('admin');
await admin.call('demoSignIn', { accessCode: ACCESS_CODE });
const persona = async (s, key) => signInWithCustomToken(s.auth, (await s.call('demoSignIn', { accessCode: ACCESS_CODE, persona: key })).token);
await persona(admin, 'admin');
await sleep(16000); // past the reset window, so triggers run

// 1. Pat asked for work before having a login; the admin then adds Pat and Lee to the company.
await db.doc('jobs/pat-earlier').set({ client: 'Pat', clientEmail: 'pat@example-compute.example', status: 'Pending', billingMigrated: true, invoiceSent: false, clientSignedOff: false, createdAt: new Date() });
await admin.call('createStaffAccount', { email: 'Pat@Example-Compute.example', password: PASSWORD, name: 'Pat Manager', role: 'client', companyName: 'example compute co. (demo)', companyAccess: 'manager' });
await admin.call('createStaffAccount', { email: 'lee@example-compute.example', password: PASSWORD, name: 'Lee Member', role: 'client', companyName: COMPANY_NAME, companyAccess: 'member' });
check('both joined the existing company, not a duplicate', (await db.collection('companies').get()).size === 2
  && (await db.collection('users').where('companyId', '==', COMPANY).get()).size === 5); // Casey, Jamie and Taylor are seeded
check('work Pat requested before having a login joined the company', (await job('pat-earlier')).companyId === COMPANY);

// Older data: a login and its records saved with capitals or stray spaces, as typed.
await adminAuth.createUser({ uid: 'kim-uid', email: 'kim@example-compute.example', password: PASSWORD, emailVerified: true });
await db.doc('users/kim-uid').set({ uid: 'kim-uid', email: 'Kim@example-compute.example', displayName: 'Kim', role: 'client' });
await db.doc('jobs/kim-caps').set({ client: 'Kim', clientEmail: 'KIM@Example-Compute.example', status: 'Pending', billingMigrated: true, invoiceSent: false, clientSignedOff: false, createdAt: new Date() });
await db.doc('quotes/kim-quote').set({ client: 'Kim', clientEmail: 'Kim@example-compute.example ', status: 'Draft' });
await sleep(3000);
const kimSaved = await admin.call('setClientCompany', { uid: 'kim-uid', companyName: COMPANY_NAME, companyAccess: 'manager' });
await sleep(3000); // any trigger that would undo the link has run
const [kimJob, kimQuote, kimUser] = [await job('kim-caps'), (await db.doc('quotes/kim-quote').get()).data(), (await db.doc('users/kim-uid').get()).data()];
check('saving a company links records saved with capitals, and corrects the emails', kimSaved.jobs === 1 && kimSaved.recordsMoved === 2
  && [kimJob, kimQuote].every((r) => r.companyId === COMPANY && r.clientEmail === 'kim@example-compute.example') && kimUser.email === 'kim@example-compute.example', JSON.stringify(kimSaved));
const kimAgain = await admin.call('setClientCompany', { uid: 'kim-uid', companyName: COMPANY_NAME, companyAccess: 'manager' });
check('saving again changes nothing and still counts the job', kimAgain.jobs === 1 && kimAgain.recordsMoved === 0);
await admin.call('setClientCompany', { uid: 'kim-uid', companyName: '' });

const signIn = async (s, email) => {
  const user = await adminAuth.getUserByEmail(email);
  await adminAuth.updateUser(user.uid, { emailVerified: true });
  await until(() => adminAuth.getUser(user.uid), (u) => u.customClaims?.role === 'client');
  await signInWithEmailAndPassword(s.auth, email, PASSWORD);
  return user.uid;
};
const pat = session('pat');
const lee = session('lee');
const other = session('other');
const taylor = session('taylor');
await signIn(pat, 'pat@example-compute.example');
const leeUid = await signIn(lee, 'lee@example-compute.example');
await persona(other, 'clientSample');
await persona(taylor, 'clientTeamMember');

// 2. Shared jobs
const open = async (s) => (await getDocsFromServer(query(collection(s.store, 'jobs'), where('companyId', '==', COMPANY), where('status', '!=', 'Completed')))).docs.map((d) => d.id).sort();
const [patJobs, leeJobs] = [await open(pat), await open(lee)];
check('Pat and Lee see the same company jobs', patJobs.length > 1 && patJobs.includes('pat-earlier') && patJobs.includes('demo-job-07') && JSON.stringify(patJobs) === JSON.stringify(leeJobs), patJobs.join(', '));
check('the seeded team member persona sees the same company jobs', JSON.stringify(await open(taylor)) === JSON.stringify(patJobs));
check('another company cannot list or open them', await denied(open(other)) && await denied(getDocFromServer(doc(other.store, 'jobs/demo-job-07'))));

// 3. A team member cannot approve, pay or see money
const signOff = (s, id) => updateDoc(doc(s.store, 'jobs', id), { clientSignedOff: true, updatedAt: new Date(), updatedBy: s.auth.currentUser.email });
const unpaid = (await db.collection('jobs').where('companyId', '==', COMPANY).where('invoiceSent', '==', true).get()).docs;
let owing = null;
for (const candidate of unpaid) if ((await candidate.ref.collection('payments').get()).empty) owing = candidate.id;
check('Lee cannot sign off', await denied(signOff(lee, 'demo-job-07')));
check('Lee cannot see billing', await denied(getDocFromServer(doc(lee.store, 'jobBilling', owing))));
check('Lee cannot pay, open the invoice or accept a quote', await denied(lee.call('createPaymentCheckout', { jobId: owing }))
  && await denied(lee.call('getInvoicePdf', { jobId: owing })) && await denied(lee.call('acceptQuote', quoteAcceptance)));
check('another company cannot pay, open the invoice or accept the quote', await denied(other.call('createPaymentCheckout', { jobId: owing }))
  && await denied(other.call('getInvoicePdf', { jobId: owing })) && await denied(other.call('acceptQuote', quoteAcceptance)));

// 4. What Pat does is recorded under Pat, though a colleague is the job contact
await signOff(pat, 'demo-job-07');
const signed = await until(() => job('demo-job-07'), (data) => data.clientSignedOffBy);
check('the job names who signed off, and when', signed.clientSignedOffBy === 'pat@example-compute.example' && signed.clientSignedOffName === 'Pat Manager' && Boolean(signed.clientSignedOffAt) && signed.clientEmail === 'client@sv-demo.example');
const signEntries = await until(() => audit('demo-job-07', 'updated'), (entries) => entries.length > 0);
check('the audit log names Pat for the sign-off, once', signEntries.length === 1 && signEntries[0].actorName === 'Pat Manager' && signEntries[0].changes.clientSignedOff?.to === true, JSON.stringify(signEntries.map((e) => [e.actorEmail, Object.keys(e.changes)])));

const termsRejected = (promise) => promise.then(() => false, err => /failed-precondition/.test(err.code));
check('manager cannot accept without acknowledgment', await termsRejected(pat.call('acceptQuote', { quoteId: 'demo-quote-02' })));
check('manager cannot accept an obsolete terms version', await termsRejected(pat.call('acceptQuote', { ...quoteAcceptance, termsVersion: 'obsolete' })));
const { jobId: quoteJobId } = await pat.call('acceptQuote', quoteAcceptance);
const quote = (await db.doc('quotes/demo-quote-02').get()).data();
check('server recorded acknowledged terms with verified manager, company, quote and total',
  quote.termsAcceptance?.version === serviceTerms.version && quote.termsAcceptance.acceptedBy === 'pat@example-compute.example'
  && quote.termsAcceptance.companyId === COMPANY && quote.termsAcceptance.quoteId === 'demo-quote-02'
  && Number.isInteger(quote.termsAcceptance.totalCents) && Boolean(quote.termsAcceptance.acceptedAt));
check('the quote names who accepted it', quote.acceptedBy === 'pat@example-compute.example' && quote.acceptedByName === 'Pat Manager');
check('the audit log names Pat for the quote', (await audit(quoteJobId, 'quoteAccepted'))[0]?.actorName === 'Pat Manager');
check('Lee sees the job the quote created', (await open(lee)).includes(quoteJobId));

check('Pat can open the invoice', (await pat.call('getInvoicePdf', { jobId: owing })).base64?.length > 100 && (await audit(owing, 'invoiceOpened'))[0]?.actorName === 'Pat Manager');
await pat.call('createPaymentCheckout', { jobId: owing });
const payment = (await db.collection(`jobs/${owing}/payments`).get()).docs[0]?.data();
const paidEntries = await until(() => audit(owing, 'paid'), (entries) => entries.length > 0);
check('the payment and the audit log name Pat', payment?.paidBy === 'pat@example-compute.example' && paidEntries[0]?.actorName === 'Pat Manager');

// 5. Staff replies reach the whole company
await db.collection('jobs/demo-job-07/clientMessages').add({ text: 'All done, thanks.', authorEmail: 'admin@sv-demo.example', authorName: 'Avery', authorRole: 'admin', createdAt: new Date() });
const pushes = await until(async () => (await db.collection('demoOutbox').where('channel', '==', 'push').get()).docs.map((d) => d.data()).filter((entry) => entry.recipientUids.includes(leeUid)), (found) => found.length > 0);
check('a staff reply notifies all five people', pushes.some((entry) => entry.recipientUids.length === 5), JSON.stringify(pushes.map((e) => e.recipients?.map((r) => r.name))));

// 6. Changing access
check('only an admin can change companies', await denied(pat.call('setClientCompany', { uid: leeUid, companyName: COMPANY_NAME, companyAccess: 'manager' })));
await admin.call('setClientCompany', { uid: leeUid, companyName: COMPANY_NAME, companyAccess: 'manager' });
check('promoting Lee applies at once, without signing in again', (await getDocFromServer(doc(lee.store, 'jobBilling', owing))).exists());
await admin.call('setClientCompany', { uid: leeUid, companyName: '' });
check('removing Lee ends access at once', await denied(open(lee)) && await denied(getDocFromServer(doc(lee.store, 'jobs/demo-job-07'))));
const accountEntries = (await db.collection('auditLog').where('entityType', '==', 'account').get()).docs.map((d) => d.data());
check('access changes are recorded', accountEntries.length === 5 && accountEntries.every((entry) => entry.actorEmail === 'admin@sv-demo.example'));

// 7. Changing a job's contact moves it to the new contact's company
await db.doc('jobs/pat-earlier').update({ clientEmail: 'ops@sample-ridge.example' });
check("a job follows its contact's company", (await until(() => job('pat-earlier'), (data) => data.companyId === 'demo-company-sample')).companyId === 'demo-company-sample');
await db.doc('jobs/pat-earlier').update({ clientEmail: 'nobody@elsewhere.example' });
check('and belongs to no company when the new contact has none', !(await until(() => job('pat-earlier'), (data) => !data.companyId)).companyId);

// 8. Deleting a login ends access but keeps the company's jobs and the names on record
const patUid = pat.auth.currentUser.uid;
await admin.call('deleteStaffAccount', { uid: patUid });
check('a deleted login loses access at once', await denied(getDocFromServer(doc(pat.store, 'jobs/demo-job-07'))));
const kept = await job('demo-job-07');
check('the company keeps the job, still naming who signed', kept.companyId === COMPANY && kept.clientSignedOffName === 'Pat Manager');

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
