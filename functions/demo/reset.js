// Wipes the demo project and re-seeds the canonical fictional dataset. Seeding always resets
// first, so running it any number of times yields the same state (idempotent).
// Only ever runs in the demo project: every entry point calls assertDemoProject first.
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { FieldValue } = require('firebase-admin/firestore');
const { PERSONAS, PERSONA_UIDS, personaProfile } = require('./personas');
const { buildDemoData } = require('./seedData');
const { renderDemoInvoices } = require('./invoices');
const { RESET_DOC, assertDemoProject, toMillis, withinReset } = require('./resetWindow');

const STALE_LOCK_MS = 10 * 60 * 1000;
const BATCH_LIMIT = 400;
const MEDIA_DIR = path.join(__dirname, 'media');

// Every collection the demo can write. systemMetadata (reset lock) and demoAccessLimits
// (access-code lockouts) are deliberately kept across resets.
const WIPE_COLLECTIONS = Object.freeze([
  'jobs', 'jobBilling', 'invoiceBilling', 'parts', 'stockEvents', 'quotes', 'maintenanceContracts',
  'rescheduleRequests', 'reviews', 'smsConsents', 'auditLog', 'demoOutbox', 'badges', 'technicians',
  'websiteIntakeLimits', 'websiteIntakes', 'websiteIntakeBilling', 'websiteIntakeStats',
  'companies', 'leadFollowups', 'leadPipelineDaily',
]);

// Independent batches, committed in parallel.
async function commitInBatches(db, writes) {
  const batches = [];
  for (let i = 0; i < writes.length; i += BATCH_LIMIT) {
    const batch = db.batch();
    for (const [ref, data] of writes.slice(i, i + BATCH_LIMIT)) batch.set(ref, data);
    batches.push(batch.commit());
  }
  await Promise.all(batches);
  return batches.length;
}

async function acquireLock(db, reason) {
  const ref = db.doc(RESET_DOC);
  await db.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data();
    const started = toMillis(current?.startedAt);
    if (current?.inProgress === true && started != null && Date.now() - started < STALE_LOCK_MS) {
      throw new Error('A demo reset is already running.');
    }
    tx.set(ref, { inProgress: true, startedAt: FieldValue.serverTimestamp(), finishedAt: null, reason }, { merge: true });
  });
}

async function wipeFirestore(db) {
  // Keep persona profile docs (deleting them would make syncRoleClaim strip their role claim);
  // they are overwritten below. Delete every other profile and all per-user subcollections.
  const users = await db.collection('users').get();
  const userDeletes = users.docs.map(async (userDoc) => {
    if (!PERSONA_UIDS.includes(userDoc.id)) return db.recursiveDelete(userDoc.ref);
    const subcollections = await userDoc.ref.listCollections();
    return Promise.all(subcollections.map((sub) => db.recursiveDelete(sub)));
  });
  await Promise.all([...WIPE_COLLECTIONS.map((name) => db.recursiveDelete(db.collection(name))), ...userDeletes]);
}

// Public download URL in the same form getDownloadURL() returns (token-based), so seeded media
// behaves exactly like files uploaded through the app.
function downloadUrl(bucketName, objectPath, token) {
  const emulatorHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  const origin = emulatorHost ? `http://${emulatorHost.replace(/^https?:\/\//, '')}` : 'https://firebasestorage.googleapis.com';
  return `${origin}/v0/b/${bucketName}/o/${encodeURIComponent(objectPath)}?alt=media&token=${token}`;
}

// Uploads every seeded photo and attachment in parallel and fills in the doc fields that depend
// on the upload (url, and size for attachments). Each source file is read once.
async function uploadSeedMedia(bucket, jobs) {
  const sources = new Map();
  const read = (name) => {
    if (!sources.has(name)) sources.set(name, fs.readFile(path.join(MEDIA_DIR, name)));
    return sources.get(name);
  };
  const items = jobs.flatMap((job) => [...job.photos, ...job.files]);
  await Promise.all(items.map(async (item) => {
    const bytes = await read(item.source);
    const token = crypto.randomUUID();
    await bucket.file(item.data.path).save(bytes, {
      resumable: false,
      contentType: item.contentType,
      metadata: { cacheControl: 'private, max-age=3600', metadata: { firebaseStorageDownloadTokens: token } },
    });
    item.data.url = downloadUrl(bucket.name, item.data.path, token);
    if (item.contentType === 'application/pdf') item.data.size = bytes.length;
  }));
  return items.length;
}

async function upsertPersonaAccount(auth, persona) {
  const profile = { email: persona.email, emailVerified: true, displayName: persona.displayName, disabled: false };
  await auth.getUser(persona.uid)
    .then(() => auth.updateUser(persona.uid, profile))
    .catch(async (err) => {
      if (err.code !== 'auth/user-not-found') throw err;
      await auth.createUser({ uid: persona.uid, ...profile });
    });
  await auth.setCustomUserClaims(persona.uid, { role: persona.role });
}

/**
 * Makes sure one persona can sign in even if it was added after the last reset: creates the
 * Auth account (verified email, role claim) and profile doc only when they are missing.
 */
async function ensurePersonaReady({ db, auth, persona }) {
  const account = await auth.getUser(persona.uid).catch((err) => {
    if (err.code === 'auth/user-not-found') return null;
    throw err;
  });
  if (!account || account.customClaims?.role !== persona.role || account.email !== persona.email || !account.emailVerified) {
    await upsertPersonaAccount(auth, persona);
  }
  const profileRef = db.collection('users').doc(persona.uid);
  if (!(await profileRef.get()).exists) {
    await profileRef.set(personaProfile(persona));
  }
}

async function syncAuthUsers(auth) {
  for (const persona of Object.values(PERSONAS)) await upsertPersonaAccount(auth, persona);
  // Remove every account created during demos (e.g. through Add user).
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    const extra = page.users.map((user) => user.uid).filter((uid) => !PERSONA_UIDS.includes(uid));
    if (extra.length) await auth.deleteUsers(extra);
    pageToken = page.pageToken;
  } while (pageToken);
}

// Renders and uploads the seeded jobs' invoices (in parallel) where the app's getInvoicePdf reads them.
async function uploadSeedInvoices(bucket, data) {
  const invoices = await renderDemoInvoices(data.jobs, data.invoiceBilling);
  await Promise.all(invoices.map(({ path: objectPath, bytes }) => bucket.file(objectPath).save(bytes, {
    resumable: false,
    contentType: 'application/pdf',
    metadata: { cacheControl: 'private, max-age=0' },
  })));
  return invoices.length;
}

async function writeSeed(db, data, nowMs) {
  const writes = [];
  const add = (ref, docData) => writes.push([ref, docData]);
  for (const user of data.users) add(db.collection('users').doc(user.uid), user.data);
  for (const tech of data.technicians) add(db.collection('technicians').doc(tech.uid), tech.data);
  for (const part of data.parts) add(db.collection('parts').doc(part.id), part.data);
  add(db.doc('invoiceBilling/invoice_details'), data.invoiceBilling);
  // Demo-only lead cohort: two genuine fictional leads and one explicitly
  // excluded QA request. No real mailbox or production intake is involved.
  const demoLead = (id, age, extras) => add(db.collection('websiteIntakes').doc(id), {
    fullName: 'Fictional demo contact', companyName: 'Example Demo Company',
    email: 'demo-lead@example.invalid', phone: '', serviceType: 'Remote Hands',
    location: 'Fictional demo data center', scopeOfWork: 'Fictional request for the lead approval demonstration.',
    urgencyLevel: 'Normal', status: 'Pending review',
    createdAt: new Date(nowMs - age * 86400000), ...extras,
  });
  demoLead('DemoLeadRequest00001', 2, { delivery: {
    customer: { state: 'failed', attempts: 3, failureReason: 'rateLimit', dueAt: null, revision: 6 },
    management: { state: 'sent', attempts: 1, dueAt: null, revision: 2 },
  }, deliveryDueAt: null });
  demoLead('DemoLeadRequest00002', 4, { email: 'demo-quote-contact@example.invalid', serviceType: 'Rack & Stack', delivery: {
    customer: { state: 'unknown', attempts: 1, failureReason: 'unknown', dueAt: null, revision: 2 },
    management: { state: 'sent', attempts: 1, dueAt: null, revision: 2 },
  }, deliveryDueAt: null });
  demoLead('DemoLeadRequest00003', 3, { status: 'Excluded test', isTestData: true, delivery: {
    customer: { state: 'failed', attempts: 3, failureReason: 'rateLimit', dueAt: null, revision: 6 },
  }, deliveryDueAt: null });
  add(db.doc('websiteIntakeStats/summary'), { received: 2, approved: 0, declined: 0 });

  for (const [collection, docs] of [['companies', data.companies], ['quotes', data.quotes], ['maintenanceContracts', data.maintenanceContracts], ['rescheduleRequests', data.rescheduleRequests], ['reviews', data.reviews]]) {
    for (const entry of docs) add(db.collection(collection).doc(entry.id), entry.data);
  }
  for (const job of data.jobs) {
    const jobRef = db.collection('jobs').doc(job.id);
    add(jobRef, job.data);
    if (job.billing) add(db.collection('jobBilling').doc(job.id), job.billing);
    for (const [sub, docs] of [['consumables', job.consumables], ['payments', job.payments], ['photos', job.photos], ['files', job.files], ['messages', job.messages], ['clientMessages', job.clientMessages]]) {
      for (const entry of docs) add(jobRef.collection(sub).doc(entry.id), entry.data);
    }
  }
  const batches = await commitInBatches(db, writes);
  return { documents: writes.length, batches };
}

/**
 * Full demo reset. deps: { db, auth, bucket, projectId, nowMs?, reason?, logger? }
 * Firestore wipe, Auth sync and Storage wipe+upload run in parallel; the seed writes go last
 * because photo docs need the upload URLs.
 */
async function resetDemoData({ db, auth, bucket, projectId, nowMs = Date.now(), reason = 'manual', logger = console }) {
  assertDemoProject(projectId);
  if (!bucket) throw new Error('Demo reset needs the Storage bucket.');
  const startedMs = Date.now();
  await acquireLock(db, reason);
  try {
    const data = buildDemoData(nowMs);
    const [, , [uploads, invoices]] = await Promise.all([
      wipeFirestore(db),
      syncAuthUsers(auth),
      bucket.deleteFiles({ force: true }).then(() => Promise.all([uploadSeedMedia(bucket, data.jobs), uploadSeedInvoices(bucket, data)])),
    ]);
    const { documents, batches } = await writeSeed(db, data, nowMs);
    await db.doc(RESET_DOC).set({ inProgress: false, finishedAt: FieldValue.serverTimestamp(), lastResetAt: FieldValue.serverTimestamp(), lastError: null }, { merge: true });
    const counts = {
      jobs: data.jobs.length,
      parts: data.parts.length,
      users: data.users.length,
      quotes: data.quotes.length,
      uploads,
      invoices,
      documents,
      batches,
      durationMs: Date.now() - startedMs,
    };
    logger.log(`Demo reset (${reason}) complete`, counts);
    return counts;
  } catch (err) {
    await db.doc(RESET_DOC).set({ inProgress: false, finishedAt: FieldValue.serverTimestamp(), lastError: String(err.message).slice(0, 200) }, { merge: true }).catch(() => {});
    throw err;
  }
}

module.exports = { RESET_DOC, WIPE_COLLECTIONS, assertDemoProject, withinReset, resetDemoData, ensurePersonaReady };
