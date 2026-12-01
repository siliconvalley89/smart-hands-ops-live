// Wipes the demo project and re-seeds the canonical fictional dataset. Seeding always resets
// first, so running it any number of times yields the same state (idempotent).
// Only ever runs in the demo project: every entry point calls assertDemoProject first.
const { FieldValue } = require('firebase-admin/firestore');
const { PERSONAS, PERSONA_UIDS } = require('./personas');
const { buildDemoData } = require('./seedData');
const { RESET_DOC, assertDemoProject, toMillis, withinReset } = require('./resetWindow');

const STALE_LOCK_MS = 10 * 60 * 1000;
const BATCH_LIMIT = 400;

// Every collection the demo can write. systemMetadata (reset lock) and demoAccessLimits
// (access-code lockouts) are deliberately kept across resets.
const WIPE_COLLECTIONS = Object.freeze([
  'jobs', 'jobBilling', 'invoiceBilling', 'parts', 'stockEvents', 'quotes', 'maintenanceContracts',
  'rescheduleRequests', 'reviews', 'smsConsents', 'auditLog', 'demoOutbox', 'badges', 'technicians',
  'websiteIntakeLimits',
]);

async function commitInBatches(db, writes) {
  for (let i = 0; i < writes.length; i += BATCH_LIMIT) {
    const batch = db.batch();
    for (const [ref, data] of writes.slice(i, i + BATCH_LIMIT)) batch.set(ref, data);
    await batch.commit();
  }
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
  for (const name of WIPE_COLLECTIONS) await db.recursiveDelete(db.collection(name));
  // Keep persona profile docs (deleting them would make syncRoleClaim strip their role claim);
  // they are overwritten below. Delete every other profile and all per-user subcollections.
  const users = await db.collection('users').get();
  for (const userDoc of users.docs) {
    if (PERSONA_UIDS.includes(userDoc.id)) {
      for (const sub of await userDoc.ref.listCollections()) await db.recursiveDelete(sub);
    } else {
      await db.recursiveDelete(userDoc.ref);
    }
  }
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
    await profileRef.set({
      uid: persona.uid, email: persona.email, displayName: persona.displayName, role: persona.role, mustChangePassword: false, demoPersona: true,
    });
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

async function writeSeed(db, nowMs) {
  const data = buildDemoData(nowMs);
  const writes = [];
  for (const user of data.users) writes.push([db.collection('users').doc(user.uid), user.data]);
  for (const tech of data.technicians) writes.push([db.collection('technicians').doc(tech.uid), tech.data]);
  for (const part of data.parts) writes.push([db.collection('parts').doc(part.id), part.data]);
  writes.push([db.doc('invoiceBilling/invoice_details'), data.invoiceBilling]);
  for (const job of data.jobs) {
    const jobRef = db.collection('jobs').doc(job.id);
    writes.push([jobRef, job.data]);
    if (job.billing) writes.push([db.collection('jobBilling').doc(job.id), job.billing]);
    for (const item of job.consumables) writes.push([jobRef.collection('consumables').doc(item.id), item.data]);
    for (const payment of job.payments) writes.push([jobRef.collection('payments').doc(payment.id), payment.data]);
  }
  await commitInBatches(db, writes);
  return { jobs: data.jobs.length, parts: data.parts.length, users: data.users.length };
}

/**
 * Full demo reset. deps: { db, auth, bucket, projectId, nowMs?, reason?, logger? }
 */
async function resetDemoData({ db, auth, bucket, projectId, nowMs = Date.now(), reason = 'manual', logger = console }) {
  assertDemoProject(projectId);
  await acquireLock(db, reason);
  try {
    await wipeFirestore(db);
    if (bucket) {
      await bucket.deleteFiles({ force: true }).catch((err) => logger.error('Demo reset: storage wipe failed:', err.message));
    }
    await syncAuthUsers(auth);
    const counts = await writeSeed(db, nowMs);
    await db.doc(RESET_DOC).set({ inProgress: false, finishedAt: FieldValue.serverTimestamp(), lastResetAt: FieldValue.serverTimestamp(), lastError: null }, { merge: true });
    logger.log(`Demo reset (${reason}) complete`, counts);
    return counts;
  } catch (err) {
    await db.doc(RESET_DOC).set({ inProgress: false, finishedAt: FieldValue.serverTimestamp(), lastError: String(err.message).slice(0, 200) }, { merge: true }).catch(() => {});
    throw err;
  }
}

module.exports = { RESET_DOC, WIPE_COLLECTIONS, assertDemoProject, withinReset, resetDemoData, ensurePersonaReady };
