import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  addDoc,
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  serverTimestamp,
  updateDoc,
  deleteDoc,
  where,
} from 'firebase/firestore';

const ADMIN = 'admin@test.dev';
const ASSISTANT = 'assistant@test.dev';
const TECH = 'tech@test.dev';
const SENIOR = 'senior@test.dev';
const CLIENT = 'client@test.dev';
const OTHER_CLIENT = 'other-client@test.dev';
const OTHER_TECH = 'other-tech@test.dev';
const MANAGER = 'manager@acme.dev';
const MEMBER = 'member@acme.dev';
const OUTSIDER = 'manager@globex.dev';

const SEED = [
  ['users/admin-uid', { uid: 'admin-uid', email: ADMIN, role: 'admin' }],
  ['users/tech-uid', { uid: 'tech-uid', email: TECH, role: 'tech' }],
  ['users/client-uid', { uid: 'client-uid', email: CLIENT, role: 'client', displayName: 'Acme' }],
  ['users/other-client-uid', { uid: 'other-client-uid', email: OTHER_CLIENT, role: 'client', displayName: 'Other' }],
  ['users/manager-uid', { uid: 'manager-uid', email: MANAGER, role: 'client', displayName: 'Mia Manager', companyId: 'acme', companyAccess: 'manager' }],
  ['users/member-uid', { uid: 'member-uid', email: MEMBER, role: 'client', displayName: 'Max Member', companyId: 'acme', companyAccess: 'member' }],
  ['users/outsider-uid', { uid: 'outsider-uid', email: OUTSIDER, role: 'client', displayName: 'Gil', companyId: 'globex', companyAccess: 'manager' }],
  ['companies/acme', { name: 'Acme', nameKey: 'acme' }],
  ['technicians/tech-uid', { uid: 'tech-uid', email: TECH, name: 'Tia', profilePhotoUrl: '' }],
  ['jobs/job-open', {
    client: 'Acme', clientEmail: CLIENT, assignedTechEmail: TECH, status: 'Assigned',
    billingMigrated: true, invoiceSent: false, clientSignedOff: false,
  }],
  ['jobs/job-ready', {
    client: 'Acme', clientEmail: CLIENT, assignedTechEmail: TECH, status: 'Ready for Signoff',
    billingMigrated: true, invoiceSent: false, clientSignedOff: false,
  }],
  ['jobs/job-done', {
    client: 'Acme', clientEmail: CLIENT, assignedTechEmail: TECH, status: 'Completed',
    billingMigrated: true, invoiceSent: true, clientSignedOff: true,
  }],
  ['jobs/job-legacy', {
    client: 'Acme', clientEmail: CLIENT, assignedTechEmail: TECH, status: 'Assigned',
    billingMigrated: false, invoiceSent: false, clientSignedOff: false,
  }],
  ['jobs/job-senior', {
    client: 'Acme', clientEmail: CLIENT, assignedTechEmail: SENIOR, status: 'Assigned',
    billingMigrated: true, invoiceSent: false, clientSignedOff: false,
  }],
  ['jobs/job-invoiced', {
    client: 'Acme', clientEmail: CLIENT, assignedTechEmail: TECH, status: 'Assigned',
    billingMigrated: true, invoiceSent: true, clientSignedOff: false,
  }],
  ['jobs/job-onsite', {
    client: 'Acme', clientEmail: CLIENT, assignedTechEmail: TECH, status: 'On Site',
    billingMigrated: true, invoiceSent: false, clientSignedOff: false,
  }],
  ['jobs/job-out-recent', {
    client: 'Acme', clientEmail: CLIENT, assignedTechEmail: TECH, status: 'On Site',
    billingMigrated: true, invoiceSent: false, clientSignedOff: false, checkOutAt: new Date(Date.now() - 30 * 60 * 1000),
  }],
  ['jobs/job-out-old', {
    client: 'Acme', clientEmail: CLIENT, assignedTechEmail: TECH, status: 'On Site',
    billingMigrated: true, invoiceSent: false, clientSignedOff: false, checkOutAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
  }],
  ['jobs/job-out-expired', {
    client: 'Acme', clientEmail: CLIENT, assignedTechEmail: TECH, status: 'On Site',
    billingMigrated: true, invoiceSent: false, clientSignedOff: false, checkOutAt: new Date(Date.now() - 13 * 60 * 60 * 1000),
  }],
  ['jobs/job-out-old/photos/ph-old', { type: 'before', url: 'https://x/old.jpg', path: 'jobs/job-out-old/old.jpg', uploadedAt: new Date(), uploadedBy: TECH }],
  ['jobs/job-open/consumables/c1', { description: 'Cable', qty: 1 }],
  ['jobs/job-done/consumables/c2', { description: 'Clamp', qty: 2 }],
  ['jobs/job-open/photos/ph-seed', { type: 'before', url: 'https://x/seed.jpg', path: 'jobs/job-open/seed.jpg', uploadedAt: new Date(), uploadedBy: TECH }],
  ['jobs/job-done/photos/ph-done', { type: 'after', url: 'https://x/done.jpg', path: 'jobs/job-done/done.jpg', uploadedAt: new Date(), uploadedBy: TECH }],
  ['jobs/job-open/files/fi-seed', { name: 'manual.pdf', url: 'https://x/manual.pdf', size: 1000, type: 'application/pdf', path: 'jobs/job-open/manual.pdf', uploadedAt: new Date(), uploadedBy: TECH }],
  ['parts/part-cable', { name: 'Cable', sku: 'CBL-1', onHand: 10, reorderPoint: 2 }],
  ['jobs/job-open/consumables/c-part', { description: 'Cable', qty: 1, partId: 'part-cable' }],
  ['jobs/job-open/payments/p1', {
    amount: 250, method: 'check', reference: '#101', receivedAt: new Date(), recordedAt: new Date(),
    recordedBy: ADMIN, voided: false,
  }],
  ['jobBilling/job-open', { total: 500 }],
  ['invoiceBilling/invoice_details', { companyName: 'Silicon Valley Smart Hands LLC' }],
  ['systemMetadata/billingMigration', { done: true }],
  ['reviews/r-pending', { name: 'Jane Doe', company: 'Acme', rating: 5, text: 'Great work on the rack deployment.', status: 'pending', createdAt: new Date() }],
  ['badges/tech-uid', { role: 'tech' }],
  ['auditLog/seed-1', { entityType: 'job', jobId: 'job-open', action: 'created', actorEmail: ADMIN, createdAt: new Date() }],
];

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-smart-hands-ops',
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
});

after(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    for (const [path, data] of SEED) {
      await setDoc(doc(db, path), data);
    }
  });
});

const verified = (uid, role, email) => testEnv
  .authenticatedContext(uid, { role, email, email_verified: true }).firestore();
const unverified = (uid, role, email) => testEnv
  .authenticatedContext(uid, { role, email, email_verified: false }).firestore();

const as = {
  admin: () => verified('admin-uid', 'admin', ADMIN),
  assistant: () => verified('assistant-uid', 'adminAssistant', ASSISTANT),
  tech: () => verified('tech-uid', 'tech', TECH),
  otherTech: () => verified('other-tech-uid', 'tech', OTHER_TECH),
  unverifiedTech: () => unverified('tech-uid', 'tech', TECH),
  senior: () => verified('senior-uid', 'seniorConsultant', SENIOR),
  client: () => verified('client-uid', 'client', CLIENT),
  unverifiedClient: () => unverified('client-uid', 'client', CLIENT),
  otherClient: () => verified('other-client-uid', 'client', OTHER_CLIENT),
  manager: () => verified('manager-uid', 'client', MANAGER),
  member: () => verified('member-uid', 'client', MEMBER),
  outsider: () => verified('outsider-uid', 'client', OUTSIDER),
  noRole: () => testEnv.authenticatedContext('nobody-uid', { email: 'nobody@test.dev', email_verified: true }).firestore(),
  anon: () => testEnv.unauthenticatedContext().firestore(),
};

const newPayment = (overrides = {}) => ({
  amount: 100, method: 'card', reference: '', receivedAt: new Date(), recordedAt: new Date(),
  recordedBy: ADMIN, voided: false, ...overrides,
});

const newJob = (overrides = {}) => ({
  client: 'Globex', clientEmail: CLIENT, status: 'Pending', billingMigrated: true,
  invoiceSent: false, createdByRole: 'adminAssistant', updatedBy: ASSISTANT, ...overrides,
});

describe('jobs', () => {
  it('admin reads any job', async () => {
    await assertSucceeds(getDoc(doc(as.admin(), 'jobs/job-done')));
  });

  it('response timer metadata is server-owned, even for administrators', async () => {
    const responseTimer = { revision: 1, totalPausedMs: 0, pausedAtMs: 123, reason: 'scopePricing' };
    for (const ctx of [as.admin(), as.assistant(), as.tech(), as.client(), as.anon()]) {
      await assertFails(updateDoc(doc(ctx, 'jobs/job-open'), { responseTimer }));
    }
    await assertFails(setDoc(doc(as.admin(), 'jobs/forged-timer'), newJob({ responseTimer })));
    // Server-set timer fields do not block ordinary admin edits.
    await testEnv.withSecurityRulesDisabled(ctx => updateDoc(doc(ctx.firestore(), 'jobs/job-open'), { responseTimer }));
    await assertSucceeds(updateDoc(doc(as.admin(), 'jobs/job-open'), { details: 'Updated scope' }));
    await assertFails(updateDoc(doc(as.admin(), 'jobs/job-open'), { 'responseTimer.pausedAtMs': null }));
  });

  it('assistant reads open migrated jobs but not completed ones', async () => {
    await assertSucceeds(getDoc(doc(as.assistant(), 'jobs/job-open')));
    await assertFails(getDoc(doc(as.assistant(), 'jobs/job-done')));
  });

  it('verified assigned tech and senior consultant read their job', async () => {
    await assertSucceeds(getDoc(doc(as.tech(), 'jobs/job-open')));
    await assertSucceeds(getDoc(doc(verified('senior-uid', 'seniorConsultant', TECH), 'jobs/job-open')));
  });

  it('unverified or unassigned tech cannot read the job', async () => {
    await assertFails(getDoc(doc(as.unverifiedTech(), 'jobs/job-open')));
    await assertFails(getDoc(doc(verified('other-tech', 'tech', 'other-tech@test.dev'), 'jobs/job-open')));
  });

  it('verified owner client reads own job only', async () => {
    await assertSucceeds(getDoc(doc(as.client(), 'jobs/job-open')));
    await assertFails(getDoc(doc(as.otherClient(), 'jobs/job-open')));
    await assertFails(getDoc(doc(as.unverifiedClient(), 'jobs/job-open')));
  });

  it('no-role, anonymous, and unverified users read nothing', async () => {
    await assertFails(getDoc(doc(as.noRole(), 'jobs/job-open')));
    await assertFails(getDoc(doc(as.anon(), 'jobs/job-open')));
  });

  it('assistant creates a pending job with no embedded billing', async () => {
    await assertSucceeds(setDoc(doc(as.assistant(), 'jobs/new-1'), newJob()));
  });

  it('assistant cannot create a job as completed or with invoiceSent', async () => {
    await assertFails(setDoc(doc(as.assistant(), 'jobs/new-2'), newJob({ status: 'Completed' })));
    await assertFails(setDoc(doc(as.assistant(), 'jobs/new-3'), newJob({ invoiceSent: true })));
  });

  it('client creates a pending request for self without tech fields', async () => {
    await assertSucceeds(setDoc(doc(as.client(), 'jobs/new-client-1'), newJob({ createdByRole: 'client', updatedBy: CLIENT })));
  });

  it('client cannot create a job with a status other than Pending', async () => {
    await assertFails(setDoc(doc(as.client(), 'jobs/new-client-2'), newJob({ createdByRole: 'client', updatedBy: CLIENT, status: 'Assigned' })));
  });

  it('client cannot create a job already marked invoiced or signed off', async () => {
    await assertFails(setDoc(doc(as.client(), 'jobs/new-client-7'), newJob({ createdByRole: 'client', updatedBy: CLIENT, invoiceSent: true })));
    await assertFails(setDoc(doc(as.client(), 'jobs/new-client-8'), newJob({ createdByRole: 'client', updatedBy: CLIENT, clientSignedOff: true })));
  });

  it('client cannot pick a technician when creating a job', async () => {
    await assertFails(setDoc(doc(as.client(), 'jobs/new-client-3'), newJob({
      createdByRole: 'client', updatedBy: CLIENT, assignedTechEmail: TECH, assignedTechName: 'Tia',
    })));
  });

  it('client cannot create a job for another client or as admin', async () => {
    await assertFails(setDoc(doc(as.client(), 'jobs/new-client-4'), newJob({ createdByRole: 'client', updatedBy: CLIENT, clientEmail: OTHER_CLIENT })));
    await assertFails(setDoc(doc(as.client(), 'jobs/new-client-5'), newJob({ createdByRole: 'admin', updatedBy: CLIENT })));
  });

  it('creates must be attributed to the signed-in user', async () => {
    await assertFails(setDoc(doc(as.assistant(), 'jobs/new-4'), newJob({ updatedBy: ADMIN })));
    await assertFails(setDoc(doc(as.client(), 'jobs/new-client-6'), newJob({ createdByRole: 'client' })));
  });

  it('assigned tech advances status when attributed to themself', async () => {
    await assertSucceeds(updateDoc(doc(as.tech(), 'jobs/job-open'), { status: 'En Route', updatedBy: TECH, updatedAt: new Date() }));
  });

  it('tech status writes must be attributed to themself', async () => {
    await assertFails(updateDoc(doc(as.tech(), 'jobs/job-open'), { status: 'En Route', updatedAt: new Date() }));
    await assertFails(updateDoc(doc(as.tech(), 'jobs/job-open'), { status: 'En Route', updatedBy: ADMIN, updatedAt: new Date() }));
  });

  it('assigned tech cannot change client-only or billing fields', async () => {
    await assertFails(updateDoc(doc(as.tech(), 'jobs/job-open'), { clientSignedOff: true, updatedBy: TECH }));
    await assertFails(updateDoc(doc(as.tech(), 'jobs/job-open'), { serviceFee: 1, updatedBy: TECH }));
  });

  it('tech cannot edit a completed or invoiced job', async () => {
    await assertFails(updateDoc(doc(as.tech(), 'jobs/job-done'), { status: 'Completed', updatedBy: TECH, updatedAt: new Date() }));
    await assertFails(updateDoc(doc(as.tech(), 'jobs/job-invoiced'), { status: 'En Route', updatedBy: TECH, updatedAt: new Date() }));
    await assertFails(updateDoc(doc(as.tech(), 'jobs/job-invoiced'), { checkOutAt: new Date(), updatedBy: TECH, updatedAt: new Date() }));
  });

  it('tech can only record check-in as themself', async () => {
    await assertSucceeds(updateDoc(doc(as.tech(), 'jobs/job-onsite'), { checkInTechEmail: TECH, checkInTechName: 'Tia', updatedBy: TECH, updatedAt: new Date() }));
    await assertFails(updateDoc(doc(as.tech(), 'jobs/job-onsite'), { checkInTechEmail: SENIOR, checkInTechName: 'Sam', updatedBy: TECH, updatedAt: new Date() }));
  });

  it('assistant can reassign a tech on an open job but not close it', async () => {
    await assertSucceeds(updateDoc(doc(as.assistant(), 'jobs/job-open'), {
      assignedTechEmail: SENIOR, assignedTechName: 'Sam', updatedBy: ASSISTANT, updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(as.assistant(), 'jobs/job-open'), { status: 'Completed', updatedBy: ASSISTANT }));
    await assertFails(updateDoc(doc(as.assistant(), 'jobs/job-open'), { assignedTechEmail: SENIOR, updatedBy: ADMIN }));
  });

  it('owner client signs off a ready job only, without completing it', async () => {
    await assertSucceeds(updateDoc(doc(as.client(), 'jobs/job-ready'), { clientSignedOff: true, updatedBy: CLIENT, updatedAt: new Date() }));
    await assertFails(updateDoc(doc(as.client(), 'jobs/job-open'), { clientSignedOff: true, updatedBy: CLIENT, updatedAt: new Date() }));
    await assertFails(updateDoc(doc(as.otherClient(), 'jobs/job-ready'), { clientSignedOff: true, updatedBy: OTHER_CLIENT, updatedAt: new Date() }));
    await assertFails(updateDoc(doc(as.client(), 'jobs/job-ready'), { clientSignedOff: true, updatedBy: ADMIN, updatedAt: new Date() }));
  });

  it('owner client cannot set status to Completed', async () => {
    await assertFails(updateDoc(doc(as.client(), 'jobs/job-ready'), { status: 'Completed', clientSignedOff: true, updatedBy: CLIENT }));
    await assertFails(updateDoc(doc(as.client(), 'jobs/job-ready'), { status: 'Completed', updatedBy: CLIENT }));
  });

  it('only admin deletes jobs', async () => {
    await assertFails(deleteDoc(doc(as.assistant(), 'jobs/job-open')));
    await assertSucceeds(deleteDoc(doc(as.admin(), 'jobs/job-open')));
  });
});

describe('scheduling', () => {
  const start = new Date('2026-11-02T17:00:00Z');
  const end = new Date('2026-11-02T19:00:00Z');

  it('assistant sets a time on an open job', async () => {
    await assertSucceeds(updateDoc(doc(as.assistant(), 'jobs/job-open'), { scheduledFor: start, scheduledEnd: end, updatedBy: ASSISTANT, updatedAt: new Date() }));
  });

  it('assistant reassigns and reschedules an open job in one write', async () => {
    await assertSucceeds(updateDoc(doc(as.assistant(), 'jobs/job-open'), {
      assignedTechName: 'Sam', assignedTechEmail: SENIOR, assignedTechDistanceMiles: null, assignedTechDistanceKm: null,
      status: 'Assigned', statusUpdatedByRole: 'adminAssistant', scheduledFor: start, scheduledEnd: end, updatedBy: ASSISTANT, updatedAt: new Date(),
    }));
  });

  it('assistant cannot set a time on a completed job', async () => {
    await assertFails(updateDoc(doc(as.assistant(), 'jobs/job-done'), { scheduledFor: start, scheduledEnd: end }));
  });

  it('assistant can correct scheduled start and end on site but cannot edit actual check-in or checkout', async () => {
    const update = { scheduledFor: start, scheduledEnd: end, updatedBy: ASSISTANT, updatedAt: new Date() };
    await assertSucceeds(updateDoc(doc(as.assistant(), 'jobs/job-onsite'), update));
    await assertSucceeds(updateDoc(doc(as.assistant(), 'jobs/job-ready'), update));
    await assertFails(updateDoc(doc(as.assistant(), 'jobs/job-onsite'), { ...update, checkInAt: start }));
    await assertFails(updateDoc(doc(as.assistant(), 'jobs/job-onsite'), { ...update, checkOutAt: end }));
    await assertFails(updateDoc(doc(as.assistant(), 'jobs/job-onsite'), { ...update, scheduledEnd: start }));
    await assertFails(updateDoc(doc(as.assistant(), 'jobs/job-invoiced'), update));
    await assertFails(updateDoc(doc(as.assistant(), 'jobs/job-onsite'), { ...update, companyId: 'globex' }));
    await assertFails(updateDoc(doc(as.client(), 'jobs/job-onsite'), { ...update, updatedBy: CLIENT }));
  });

  it('admin sets a time on any job', async () => {
    await assertSucceeds(updateDoc(doc(as.admin(), 'jobs/job-onsite'), { scheduledFor: start, scheduledEnd: end }));
  });
});

describe('consumables', () => {
  it('assigned verified tech adds a consumable on an open job', async () => {
    await assertSucceeds(setDoc(doc(as.tech(), 'jobs/job-open/consumables/c-new'), { description: 'Cable', qty: 2 }));
  });

  it('rejects qty below 1 and extra fields', async () => {
    await assertFails(setDoc(doc(as.tech(), 'jobs/job-open/consumables/c-bad'), { description: 'Cable', qty: 0 }));
    await assertFails(setDoc(doc(as.tech(), 'jobs/job-open/consumables/c-bad2'), { description: 'Cable', qty: 1, cost: 5 }));
  });

  it('tech and admin can edit an existing consumable', async () => {
    await assertSucceeds(updateDoc(doc(as.tech(), 'jobs/job-open/consumables/c1'), { description: 'Cable 2', qty: 2, updatedAt: new Date() }));
    await assertSucceeds(updateDoc(doc(as.admin(), 'jobs/job-open/consumables/c1'), { description: 'Cable 3', qty: 3, updatedAt: new Date() }));
  });

  it('tech and admin can edit a consumable that has createdAt', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'jobs/job-open/consumables/c3'), { description: 'Clip', qty: 1, createdAt: new Date() });
    });
    await assertSucceeds(updateDoc(doc(as.tech(), 'jobs/job-open/consumables/c3'), { description: 'Clip', qty: 4, updatedAt: new Date() }));
    await assertSucceeds(updateDoc(doc(as.admin(), 'jobs/job-open/consumables/c3'), { description: 'Clip', qty: 5, updatedAt: new Date() }));
  });

  it('nobody edits consumables once the job is invoiced, admin included', async () => {
    await assertFails(setDoc(doc(as.tech(), 'jobs/job-invoiced/consumables/c-new'), { description: 'Cable', qty: 1 }));
    await assertFails(setDoc(doc(as.admin(), 'jobs/job-invoiced/consumables/c-new'), { description: 'Cable', qty: 1 }));
  });

  it('assistant cannot write consumables', async () => {
    await assertFails(setDoc(doc(as.assistant(), 'jobs/job-open/consumables/c-a'), { description: 'Cable', qty: 1 }));
  });

  it('owner client and assistant read consumables on open jobs', async () => {
    await assertSucceeds(getDoc(doc(as.client(), 'jobs/job-open/consumables/c1')));
    await assertSucceeds(getDoc(doc(as.assistant(), 'jobs/job-open/consumables/c1')));
    await assertFails(getDoc(doc(as.otherClient(), 'jobs/job-open/consumables/c1')));
  });

  it('assistant cannot read consumables on completed jobs', async () => {
    await assertFails(getDoc(doc(as.assistant(), 'jobs/job-done/consumables/c2')));
    await assertSucceeds(getDoc(doc(as.admin(), 'jobs/job-done/consumables/c2')));
  });

  it('collection group read is admin only', async () => {
    await assertSucceeds(getDocs(collectionGroup(as.admin(), 'consumables')));
    await assertFails(getDocs(collectionGroup(as.assistant(), 'consumables')));
  });
});

describe('parts and stock', () => {
  const newPart = (overrides = {}) => ({ name: 'Patch cord', sku: 'PC-6', onHand: 5, reorderPoint: 1, createdAt: new Date(), ...overrides });

  it('admin creates a valid part and rejects a negative count', async () => {
    await assertSucceeds(setDoc(doc(as.admin(), 'parts/part-new'), newPart()));
    await assertFails(setDoc(doc(as.admin(), 'parts/part-bad'), newPart({ onHand: -1 })));
    await assertFails(setDoc(doc(as.admin(), 'parts/part-bad2'), newPart({ cost: 3 })));
  });

  it('assistant and verified tech read parts; clients and unverified techs do not', async () => {
    await assertSucceeds(getDoc(doc(as.assistant(), 'parts/part-cable')));
    await assertSucceeds(getDoc(doc(as.tech(), 'parts/part-cable')));
    await assertFails(getDoc(doc(as.client(), 'parts/part-cable')));
    await assertFails(getDoc(doc(as.unverifiedTech(), 'parts/part-cable')));
  });

  it('only admin changes parts, including the on-hand count', async () => {
    await assertFails(setDoc(doc(as.tech(), 'parts/part-new'), newPart()));
    await assertFails(updateDoc(doc(as.tech(), 'parts/part-cable'), { onHand: 0 }));
    await assertSucceeds(updateDoc(doc(as.admin(), 'parts/part-cable'), { onHand: 8, updatedAt: new Date() }));
  });

  it('a consumable may reference an existing part', async () => {
    await assertSucceeds(setDoc(doc(as.tech(), 'jobs/job-open/consumables/c-new-part'), { description: 'Cable', qty: 2, partId: 'part-cable' }));
    await assertFails(setDoc(doc(as.tech(), 'jobs/job-open/consumables/c-ghost'), { description: 'Cable', qty: 2, partId: 'part-ghost' }));
  });

  it('a part-linked consumable can still be edited', async () => {
    await assertSucceeds(updateDoc(doc(as.tech(), 'jobs/job-open/consumables/c-part'), { description: 'Cable', qty: 2, updatedAt: new Date() }));
  });

  it('stock events are never readable or writable from the client', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'stockEvents/evt-1'), { createdAt: new Date() });
    });
    await assertFails(getDoc(doc(as.admin(), 'stockEvents/evt-1')));
    await assertFails(setDoc(doc(as.admin(), 'stockEvents/evt-2'), { createdAt: new Date() }));
  });
});

describe('job photos and files', () => {
  const newPhoto = (overrides = {}) => ({
    type: 'before', url: 'https://x/new.jpg', path: 'jobs/job-open/new.jpg', uploadedAt: new Date(), uploadedBy: TECH, ...overrides,
  });
  const newFile = (overrides = {}) => ({
    name: 'spec.pdf', url: 'https://x/spec.pdf', path: 'jobs/job-open/spec.pdf', size: 2048, type: 'application/pdf',
    uploadedAt: new Date(), uploadedBy: ADMIN, ...overrides,
  });

  it('assigned tech adds a photo on an open job', async () => {
    await assertSucceeds(setDoc(doc(as.tech(), 'jobs/job-open/photos/ph-new'), newPhoto()));
  });

  it('tech cannot add photos to another tech job or to an invoiced job', async () => {
    const otherTech = verified('other-tech', 'tech', 'other-tech@test.dev');
    await assertFails(setDoc(doc(otherTech, 'jobs/job-open/photos/ph-x'), newPhoto({ uploadedBy: 'other-tech@test.dev' })));
    await assertFails(setDoc(doc(as.tech(), 'jobs/job-invoiced/photos/ph-y'), newPhoto()));
  });

  it('client and unverified users cannot add photos or files', async () => {
    await assertFails(setDoc(doc(as.client(), 'jobs/job-open/photos/ph-c'), newPhoto({ uploadedBy: CLIENT })));
    await assertFails(setDoc(doc(as.client(), 'jobs/job-open/files/fi-c'), newFile({ uploadedBy: CLIENT })));
    await assertFails(setDoc(doc(as.unverifiedTech(), 'jobs/job-open/photos/ph-u'), newPhoto()));
  });

  it('rejects unknown photo types and spoofed uploaders', async () => {
    await assertFails(setDoc(doc(as.tech(), 'jobs/job-open/photos/ph-a'), newPhoto({ type: 'during' })));
    await assertFails(setDoc(doc(as.tech(), 'jobs/job-open/photos/ph-b'), newPhoto({ uploadedBy: ADMIN })));
    await assertFails(setDoc(doc(as.tech(), 'jobs/job-open/photos/ph-c'), newPhoto({ extra: true })));
  });

  it('photos and files are never edited after upload', async () => {
    await assertFails(updateDoc(doc(as.tech(), 'jobs/job-open/photos/ph-seed'), { type: 'after' }));
    await assertFails(updateDoc(doc(as.admin(), 'jobs/job-open/files/fi-seed'), { name: 'renamed.pdf' }));
  });

  it('tech and admin delete photos and files; client cannot', async () => {
    await assertFails(deleteDoc(doc(as.client(), 'jobs/job-open/photos/ph-seed')));
    await assertSucceeds(deleteDoc(doc(as.tech(), 'jobs/job-open/photos/ph-seed')));
    await assertSucceeds(deleteDoc(doc(as.admin(), 'jobs/job-open/files/fi-seed')));
  });

  it('owner client and assistant read photos on open jobs; other clients read none', async () => {
    await assertSucceeds(getDoc(doc(as.client(), 'jobs/job-open/photos/ph-seed')));
    await assertSucceeds(getDoc(doc(as.assistant(), 'jobs/job-open/photos/ph-seed')));
    await assertSucceeds(getDoc(doc(as.client(), 'jobs/job-open/files/fi-seed')));
    await assertFails(getDoc(doc(as.otherClient(), 'jobs/job-open/photos/ph-seed')));
    await assertFails(getDoc(doc(as.unverifiedClient(), 'jobs/job-open/files/fi-seed')));
  });

  it('assistant cannot read photos on completed jobs; admin can', async () => {
    await assertFails(getDoc(doc(as.assistant(), 'jobs/job-done/photos/ph-done')));
    await assertSucceeds(getDoc(doc(as.admin(), 'jobs/job-done/photos/ph-done')));
  });

  it('files over 10 MB are rejected', async () => {
    await assertFails(setDoc(doc(as.admin(), 'jobs/job-open/files/fi-big'), newFile({ size: 11 * 1024 * 1024 })));
  });

  it('tech adds photos for one hour after checkout, not after', async () => {
    await assertSucceeds(setDoc(doc(as.tech(), 'jobs/job-out-recent/photos/ph-recent'), newPhoto({ type: 'after' })));
    await assertFails(setDoc(doc(as.tech(), 'jobs/job-out-old/photos/ph-late'), newPhoto({ type: 'after' })));
    await assertFails(deleteDoc(doc(as.tech(), 'jobs/job-out-old/photos/ph-old')));
  });

  it('admin adds photos for twelve hours after checkout, not after', async () => {
    await assertSucceeds(setDoc(doc(as.admin(), 'jobs/job-out-old/photos/ph-admin'), newPhoto({ type: 'after', uploadedBy: ADMIN })));
    await assertFails(setDoc(doc(as.admin(), 'jobs/job-out-expired/photos/ph-admin-late'), newPhoto({ type: 'after', uploadedBy: ADMIN })));
    await assertFails(setDoc(doc(as.tech(), 'jobs/job-out-expired/photos/ph-tech-late'), newPhoto({ type: 'after' })));
  });
});

describe('payments', () => {
  it('admin records a valid payment', async () => {
    await assertSucceeds(setDoc(doc(as.admin(), 'jobs/job-open/payments/p-new'), newPayment()));
  });

  it('rejects invalid payment payloads', async () => {
    const db = as.admin();
    await assertFails(setDoc(doc(db, 'jobs/job-open/payments/p-a'), newPayment({ amount: 0 })));
    await assertFails(setDoc(doc(db, 'jobs/job-open/payments/p-f'), newPayment({ amount: -5 })));
    await assertFails(setDoc(doc(db, 'jobs/job-open/payments/p-b'), newPayment({ method: 'bitcoin' })));
    await assertFails(setDoc(doc(db, 'jobs/job-open/payments/p-c'), newPayment({ recordedBy: OTHER_CLIENT })));
    await assertFails(setDoc(doc(db, 'jobs/job-open/payments/p-d'), newPayment({ voided: true })));
    await assertFails(setDoc(doc(db, 'jobs/job-open/payments/p-e'), newPayment({ note: 'extra' })));
  });

  it('non-admins cannot record payments', async () => {
    await assertFails(setDoc(doc(as.tech(), 'jobs/job-open/payments/p-t'), newPayment({ recordedBy: TECH })));
    await assertFails(setDoc(doc(as.assistant(), 'jobs/job-open/payments/p-s'), newPayment({ recordedBy: ASSISTANT })));
  });

  it('admin voids a payment but cannot edit or delete it', async () => {
    const ref = doc(as.admin(), 'jobs/job-open/payments/p1');
    await assertSucceeds(updateDoc(ref, { voided: true, voidReason: 'typo', voidedBy: ADMIN, voidedAt: new Date() }));
    await assertFails(updateDoc(doc(as.admin(), 'jobs/job-open/payments/p1'), { amount: 999 }));
    await assertFails(deleteDoc(doc(as.admin(), 'jobs/job-open/payments/p1')));
  });

  it('owner client reads payments; others do not', async () => {
    await assertSucceeds(getDoc(doc(as.client(), 'jobs/job-open/payments/p1')));
    await assertFails(getDoc(doc(as.otherClient(), 'jobs/job-open/payments/p1')));
    await assertFails(getDoc(doc(as.unverifiedClient(), 'jobs/job-open/payments/p1')));
    await assertFails(getDoc(doc(as.assistant(), 'jobs/job-open/payments/p1')));
  });

  it('collection group read is admin only', async () => {
    await assertSucceeds(getDocs(collectionGroup(as.admin(), 'payments')));
    await assertFails(getDocs(collectionGroup(as.assistant(), 'payments')));
  });
});

describe('audit log', () => {
  it('admin reads entries for one job', async () => {
    await assertSucceeds(getDocs(query(collection(as.admin(), 'auditLog'), where('jobId', '==', 'job-open'))));
  });

  it('no one but admin reads the audit log', async () => {
    await assertFails(getDocs(collection(as.assistant(), 'auditLog')));
    await assertFails(getDocs(collection(as.tech(), 'auditLog')));
    await assertFails(getDocs(collection(as.client(), 'auditLog')));
  });

  it('no client can write or delete audit entries, admin included', async () => {
    await assertFails(setDoc(doc(as.admin(), 'auditLog/forged'), { entityType: 'job', jobId: 'job-open', action: 'deleted', actorEmail: TECH }));
    await assertFails(deleteDoc(doc(as.admin(), 'auditLog/seed-1')));
  });
});

describe('billing documents', () => {
  it('jobBilling: admin writes, owner client reads, others read nothing', async () => {
    await assertSucceeds(setDoc(doc(as.admin(), 'jobBilling/job-open'), { total: 600 }));
    await assertSucceeds(getDoc(doc(as.client(), 'jobBilling/job-open')));
    await assertFails(getDoc(doc(as.otherClient(), 'jobBilling/job-open')));
    await assertFails(getDoc(doc(as.tech(), 'jobBilling/job-open')));
    await assertFails(setDoc(doc(as.client(), 'jobBilling/job-open'), { total: 1 }));
  });

  it('invoiceBilling: only admin reads or writes company billing details', async () => {
    await assertSucceeds(getDoc(doc(as.admin(), 'invoiceBilling/invoice_details')));
    await assertFails(getDoc(doc(as.client(), 'invoiceBilling/invoice_details')));
    await assertFails(getDoc(doc(as.assistant(), 'invoiceBilling/invoice_details')));
    await assertFails(getDoc(doc(as.anon(), 'invoiceBilling/invoice_details')));
    await assertFails(setDoc(doc(as.client(), 'invoiceBilling/invoice_details'), { companyName: 'x' }));
    await assertSucceeds(setDoc(doc(as.admin(), 'invoiceBilling/invoice_details'), { companyName: 'Silicon Valley Smart Hands LLC' }));
  });

  it('systemMetadata: admin reads, nobody writes', async () => {
    await assertSucceeds(getDoc(doc(as.admin(), 'systemMetadata/billingMigration')));
    await assertFails(getDoc(doc(as.assistant(), 'systemMetadata/billingMigration')));
    await assertFails(setDoc(doc(as.admin(), 'systemMetadata/billingMigration'), { done: false }));
  });
});

describe('users', () => {
  it('admin reads any user; others read only themselves', async () => {
    await assertSucceeds(getDoc(doc(as.admin(), 'users/tech-uid')));
    await assertSucceeds(getDoc(doc(as.tech(), 'users/tech-uid')));
    await assertFails(getDoc(doc(as.tech(), 'users/admin-uid')));
  });

  it('user may update only push tokens and profile fields on their own doc', async () => {
    await assertSucceeds(updateDoc(doc(as.tech(), 'users/tech-uid'), { fcmTokens: ['tok-1'] }));
    await assertFails(updateDoc(doc(as.tech(), 'users/tech-uid'), { role: 'admin' }));
  });

  it('user cannot update another user doc', async () => {
    await assertFails(updateDoc(doc(as.tech(), 'users/admin-uid'), { fcmTokens: ['tok-1'] }));
  });

  it('no client-side account creation: self-signup and admin writes are denied', async () => {
    const signedUp = () => testEnv.authenticatedContext('new-uid', { email: 'new@test.dev', email_verified: true }).firestore();
    await assertFails(setDoc(doc(signedUp(), 'users/new-uid'), { uid: 'new-uid', email: 'new@test.dev', role: 'tech' }));
    await assertFails(setDoc(doc(as.admin(), 'users/new-uid'), { uid: 'new-uid', email: 'new@test.dev', role: 'tech' }));
  });
});

describe('maintenance contracts', () => {
  const contract = (overrides = {}) => ({
    client: 'Acme', clientEmail: CLIENT, task: 'Quarterly patch', location: '1 Main St', rawLocation: '1 Main St',
    lat: 37.3, lng: -121.9, frequency: 'weekly', active: true, nextRunAt: new Date(), ...overrides,
  });

  it('admin creates a valid contract', async () => {
    await assertSucceeds(setDoc(doc(as.admin(), 'maintenanceContracts/c1'), contract()));
  });

  it('rejects contracts with an unknown frequency, missing coordinates, or no schedule', async () => {
    await assertFails(setDoc(doc(as.admin(), 'maintenanceContracts/c2'), contract({ frequency: 'daily' })));
    const { lat: _lat, ...noLat } = contract();
    await assertFails(setDoc(doc(as.admin(), 'maintenanceContracts/c3'), noLat));
    await assertFails(setDoc(doc(as.admin(), 'maintenanceContracts/c4'), contract({ nextRunAt: 'soon' })));
  });

  it('only admins read or write contracts', async () => {
    await assertSucceeds(setDoc(doc(as.admin(), 'maintenanceContracts/c5'), contract()));
    await assertFails(getDoc(doc(as.assistant(), 'maintenanceContracts/c5')));
    await assertFails(getDoc(doc(as.client(), 'maintenanceContracts/c5')));
    await assertFails(setDoc(doc(as.tech(), 'maintenanceContracts/c6'), contract()));
    await assertFails(setDoc(doc(as.assistant(), 'maintenanceContracts/c7'), contract()));
  });
});

describe('technicians and badges', () => {
  it('staff read the technician list; a tech reads only their own record; clients, role-less, and anonymous users read none', async () => {
    await assertSucceeds(getDoc(doc(as.admin(), 'technicians/tech-uid')));
    await assertSucceeds(getDoc(doc(as.assistant(), 'technicians/tech-uid')));
    await assertSucceeds(getDoc(doc(as.tech(), 'technicians/tech-uid')));
    await assertFails(getDoc(doc(as.client(), 'technicians/tech-uid')));
    await assertFails(getDoc(doc(as.noRole(), 'technicians/tech-uid')));
    await assertFails(getDoc(doc(as.anon(), 'technicians/tech-uid')));
  });

  it('no client-side technician creation, even for the technician themself', async () => {
    await assertFails(setDoc(doc(as.tech(), 'technicians/new-tech'), { uid: 'new-tech', email: TECH, name: 'New' }));
  });

  it('tech updates own profile photo only', async () => {
    await assertSucceeds(updateDoc(doc(as.tech(), 'technicians/tech-uid'), { profilePhotoUrl: 'https://x/y.jpg' }));
    await assertFails(updateDoc(doc(as.tech(), 'technicians/tech-uid'), { name: 'Hacked' }));
    await assertFails(updateDoc(doc(as.assistant(), 'technicians/tech-uid'), { profilePhotoUrl: 'https://x/y.jpg' }));
  });

  it('badges: anyone reads one badge by id, only admin lists them, owners write their own', async () => {
    await assertSucceeds(getDoc(doc(as.anon(), 'badges/tech-uid')));
    await assertFails(getDocs(collection(as.anon(), 'badges')));
    await assertFails(getDocs(collection(as.tech(), 'badges')));
    await assertSucceeds(getDocs(collection(as.admin(), 'badges')));
    await assertSucceeds(setDoc(doc(as.tech(), 'badges/tech-uid'), { role: 'tech' }));
    await assertFails(setDoc(doc(as.client(), 'badges/client-uid'), { role: 'client' }));
    await assertFails(setDoc(doc(as.tech(), 'badges/other-uid'), { role: 'tech' }));
  });
});

describe('quotes', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const validQuote = (overrides = {}) => ({
    client: 'Acme', clientEmail: CLIENT, clientPhone: '', location: '1 Main St', task: 'Rack install',
    details: '', lines: [{ description: 'Cable', qty: 1, unitPrice: 10 }], serviceFee: 0, serviceFeeDescription: '',
    status: 'Draft', validUntil: new Date(Date.now() + 30 * DAY_MS), createdAt: new Date(),
    createdBy: ASSISTANT, updatedBy: ASSISTANT, ...overrides,
  });

  const seedQuote = (id, overrides = {}) => testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `quotes/${id}`), validQuote(overrides));
  });

  it('assistant and admin create a draft attributed to themselves', async () => {
    await assertSucceeds(setDoc(doc(as.assistant(), 'quotes/q-new'), validQuote()));
    await assertSucceeds(setDoc(doc(as.admin(), 'quotes/q-new-admin'), validQuote({ createdBy: ADMIN, updatedBy: ADMIN })));
  });

  it('rejects creates that are not drafts, misattributed, or malformed', async () => {
    await assertFails(setDoc(doc(as.assistant(), 'quotes/q-sent'), validQuote({ status: 'Sent' })));
    await assertFails(setDoc(doc(as.assistant(), 'quotes/q-spoof'), validQuote({ createdBy: ADMIN })));
    await assertFails(setDoc(doc(as.assistant(), 'quotes/q-empty'), validQuote({ lines: [] })));
    await assertFails(setDoc(doc(as.assistant(), 'quotes/q-price'), validQuote({ serviceFee: -5 })));
    await assertFails(setDoc(doc(as.assistant(), 'quotes/q-extra'), validQuote({ jobId: 'job-x', status: 'Draft', total: 1 })));
  });

  it('stores site coordinates only as numbers or null', async () => {
    await assertSucceeds(setDoc(doc(as.assistant(), 'quotes/q-geo'), validQuote({ lat: 37.37, lng: -121.92 })));
    await assertSucceeds(setDoc(doc(as.assistant(), 'quotes/q-geo-null'), validQuote({ lat: null, lng: null })));
    await assertFails(setDoc(doc(as.assistant(), 'quotes/q-geo-text'), validQuote({ lat: '37.37', lng: -121.92 })));
  });

  it('sending a draft can record its site coordinates', async () => {
    await seedQuote('q-geo-send');
    await assertSucceeds(updateDoc(doc(as.admin(), 'quotes/q-geo-send'), {
      status: 'Sent', sentAt: new Date(), lat: 37.37, lng: -121.92, updatedBy: ADMIN,
    }));
  });

  it('client reads only their own sent or accepted quotes, never drafts', async () => {
    await seedQuote('q-draft');
    await seedQuote('q-sent', { status: 'Sent' });
    await seedQuote('q-accepted', { status: 'Accepted', jobId: 'job-x' });
    await seedQuote('q-withdrawn', { status: 'Withdrawn' });
    await assertFails(getDoc(doc(as.client(), 'quotes/q-draft')));
    await assertFails(getDoc(doc(as.client(), 'quotes/q-withdrawn')));
    await assertSucceeds(getDoc(doc(as.client(), 'quotes/q-sent')));
    await assertSucceeds(getDoc(doc(as.client(), 'quotes/q-accepted')));
    await assertFails(getDoc(doc(as.otherClient(), 'quotes/q-sent')));
    await assertFails(getDoc(doc(as.unverifiedClient(), 'quotes/q-sent')));
  });

  it('staff read every quote; techs and anonymous users read none', async () => {
    await seedQuote('q-draft');
    await assertSucceeds(getDoc(doc(as.admin(), 'quotes/q-draft')));
    await assertSucceeds(getDoc(doc(as.assistant(), 'quotes/q-draft')));
    await assertFails(getDoc(doc(as.tech(), 'quotes/q-draft')));
    await assertFails(getDoc(doc(as.anon(), 'quotes/q-draft')));
  });

  it('clients cannot create, edit, or accept quotes', async () => {
    await seedQuote('q-sent', { status: 'Sent' });
    await assertFails(setDoc(doc(as.client(), 'quotes/q-client'), validQuote({ createdBy: CLIENT, updatedBy: CLIENT })));
    await assertFails(updateDoc(doc(as.client(), 'quotes/q-sent'), { status: 'Accepted' }));
  });

  it('draft is edited freely and sent; sent terms are fixed', async () => {
    await seedQuote('q-draft');
    await assertSucceeds(updateDoc(doc(as.assistant(), 'quotes/q-draft'), {
      lines: [{ description: 'Cable', qty: 3, unitPrice: 10 }], updatedBy: ASSISTANT,
    }));
    await assertSucceeds(updateDoc(doc(as.assistant(), 'quotes/q-draft'), { status: 'Sent', sentAt: new Date(), updatedBy: ASSISTANT }));
    await assertFails(updateDoc(doc(as.assistant(), 'quotes/q-draft'), { lines: [], updatedBy: ASSISTANT }));
    await assertFails(updateDoc(doc(as.admin(), 'quotes/q-draft'), { status: 'Accepted', updatedBy: ADMIN }));
  });

  it('a sent quote can only be withdrawn, not reworded', async () => {
    await seedQuote('q-sent', { status: 'Sent' });
    await assertFails(updateDoc(doc(as.admin(), 'quotes/q-sent'), { lines: [{ description: 'Gold cable', qty: 1, unitPrice: 1 }], updatedBy: ADMIN }));
    await assertSucceeds(updateDoc(doc(as.admin(), 'quotes/q-sent'), { status: 'Withdrawn', updatedBy: ADMIN, updatedAt: new Date() }));
  });

  it('only admin deletes, and never an accepted quote', async () => {
    await seedQuote('q-draft');
    await seedQuote('q-accepted', { status: 'Accepted', jobId: 'job-x' });
    await assertFails(deleteDoc(doc(as.assistant(), 'quotes/q-draft')));
    await assertFails(deleteDoc(doc(as.admin(), 'quotes/q-accepted')));
    await assertSucceeds(deleteDoc(doc(as.admin(), 'quotes/q-draft')));
  });
});

describe('reschedule requests', () => {
  const validRequest = (overrides = {}) => ({
    jobId: 'job-open', clientEmail: CLIENT, note: 'Please move to Friday', status: 'Open',
    createdAt: new Date(), createdBy: CLIENT, ...overrides,
  });

  const seedRequest = (id, overrides = {}) => testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `rescheduleRequests/${id}`), validRequest(overrides));
  });

  it('owner client asks to reschedule a job that is not yet under way', async () => {
    await assertSucceeds(setDoc(doc(as.client(), 'rescheduleRequests/r-new'), validRequest()));
  });

  it('client cannot request a change on a job that is on site, completed, or not theirs', async () => {
    await assertFails(setDoc(doc(as.client(), 'rescheduleRequests/r-onsite'), validRequest({ jobId: 'job-onsite' })));
    await assertFails(setDoc(doc(as.client(), 'rescheduleRequests/r-done'), validRequest({ jobId: 'job-done' })));
    await assertFails(setDoc(doc(as.otherClient(), 'rescheduleRequests/r-other'), validRequest({ clientEmail: OTHER_CLIENT, createdBy: OTHER_CLIENT })));
  });

  it('rejects requests that are spoofed, empty, oversized, pre-resolved, or carry extra fields', async () => {
    await assertFails(setDoc(doc(as.client(), 'rescheduleRequests/r-spoof'), validRequest({ createdBy: ADMIN })));
    await assertFails(setDoc(doc(as.client(), 'rescheduleRequests/r-empty'), validRequest({ note: '' })));
    await assertFails(setDoc(doc(as.client(), 'rescheduleRequests/r-long'), validRequest({ note: 'x'.repeat(501) })));
    await assertFails(setDoc(doc(as.client(), 'rescheduleRequests/r-approved'), validRequest({ status: 'Approved' })));
    await assertFails(setDoc(doc(as.client(), 'rescheduleRequests/r-extra'), validRequest({ resolution: 'done' })));
  });

  it('owner client reads own requests only', async () => {
    await seedRequest('r-own');
    await assertSucceeds(getDoc(doc(as.client(), 'rescheduleRequests/r-own')));
    await assertFails(getDoc(doc(as.otherClient(), 'rescheduleRequests/r-own')));
  });

  it('staff read requests; techs and clients cannot read others', async () => {
    await seedRequest('r-staff');
    await assertSucceeds(getDoc(doc(as.admin(), 'rescheduleRequests/r-staff')));
    await assertSucceeds(getDoc(doc(as.assistant(), 'rescheduleRequests/r-staff')));
    await assertFails(getDoc(doc(as.tech(), 'rescheduleRequests/r-staff')));
  });

  it('staff resolve an open request once, attributed to themselves', async () => {
    await seedRequest('r-approve');
    await assertSucceeds(updateDoc(doc(as.assistant(), 'rescheduleRequests/r-approve'), {
      status: 'Approved', resolvedAt: new Date(), resolvedBy: ASSISTANT,
    }));
    await seedRequest('r-decline');
    await assertFails(updateDoc(doc(as.assistant(), 'rescheduleRequests/r-decline'), {
      status: 'Declined', resolvedAt: new Date(), resolvedBy: ADMIN,
    }));
  });

  it('a resolved request cannot be changed again, and the client cannot resolve or edit it', async () => {
    await seedRequest('r-resolved', { status: 'Approved', resolvedBy: ASSISTANT, resolvedAt: new Date() });
    await assertFails(updateDoc(doc(as.admin(), 'rescheduleRequests/r-resolved'), { status: 'Declined', resolvedBy: ADMIN }));
    await seedRequest('r-client');
    await assertFails(updateDoc(doc(as.client(), 'rescheduleRequests/r-client'), { status: 'Approved', resolvedBy: CLIENT }));
    await assertFails(updateDoc(doc(as.assistant(), 'rescheduleRequests/r-client'), {
      note: 'changed', status: 'Approved', resolvedBy: ASSISTANT,
    }));
  });

  it('only admin deletes requests', async () => {
    await seedRequest('r-delete');
    await assertFails(deleteDoc(doc(as.assistant(), 'rescheduleRequests/r-delete')));
    await assertSucceeds(deleteDoc(doc(as.admin(), 'rescheduleRequests/r-delete')));
  });
});

describe('tech breaks', () => {
  const MIN = 60 * 1000;
  const HOUR = 60 * MIN;
  const closedBreak = (startAt) => ({ startAt, endAt: new Date(startAt.getTime() + 30 * MIN) });
  const setBreaks = (breaks, checkInAt = new Date()) => testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'jobs/job-onsite'), {
      client: 'Acme', clientEmail: CLIENT, assignedTechEmail: TECH, status: 'On Site',
      billingMigrated: true, invoiceSent: false, clientSignedOff: false, checkInAt, breaks,
    });
  });
  const techUpdate = (fields) => updateDoc(doc(as.tech(), 'jobs/job-onsite'), {
    status: 'On Site', updatedBy: TECH, updatedAt: new Date(), ...fields,
  });

  it('tech can start a break', async () => {
    await setBreaks([]);
    await assertSucceeds(techUpdate({ breaks: [{ startAt: new Date() }] }));
  });

  it('tech cannot clock back in less than 30 minutes after clocking out', async () => {
    await setBreaks([{ startAt: new Date(Date.now() - 5 * MIN) }]);
    await assertFails(techUpdate({ breaks: [{ startAt: new Date(Date.now() - 5 * MIN), endAt: new Date() }] }));
  });

  it('tech can clock back in once 30 minutes have passed', async () => {
    await setBreaks([{ startAt: new Date(Date.now() - 31 * MIN) }]);
    await assertSucceeds(techUpdate({ breaks: [{ startAt: new Date(Date.now() - 31 * MIN), endAt: new Date() }] }));
  });

  it('a status update during an open break is still allowed', async () => {
    await setBreaks([{ startAt: new Date(Date.now() - 5 * MIN) }]);
    await assertSucceeds(techUpdate({}));
  });

  it('tech cannot take a second break before 12 hours on site', async () => {
    const first = closedBreak(new Date(Date.now() - 2 * HOUR));
    await setBreaks([first], new Date(Date.now() - 3 * HOUR));
    await assertFails(techUpdate({ breaks: [first, { startAt: new Date() }] }));
  });

  it('tech can take a second break after 12 hours on site', async () => {
    const first = closedBreak(new Date(Date.now() - 6 * HOUR));
    await setBreaks([first], new Date(Date.now() - (12 * HOUR + MIN)));
    await assertSucceeds(techUpdate({ breaks: [first, { startAt: new Date() }] }));
  });

  it('tech cannot take a third break', async () => {
    const first = closedBreak(new Date(Date.now() - 14 * HOUR));
    const second = closedBreak(new Date(Date.now() - 1 * HOUR));
    await setBreaks([first, second], new Date(Date.now() - 15 * HOUR));
    await assertFails(techUpdate({ breaks: [first, second, { startAt: new Date() }] }));
  });
});

describe('tech checkout and sign-off gates', () => {
  const MIN = 60 * 1000;
  const HOUR = 60 * MIN;
  const seedOnsite = (fields) => testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'jobs/job-onsite'), {
      client: 'Acme', clientEmail: CLIENT, assignedTechEmail: TECH, status: 'On Site',
      billingMigrated: true, invoiceSent: false, clientSignedOff: false, ...fields,
    });
  });
  const techUpdate = (fields) => updateDoc(doc(as.tech(), 'jobs/job-onsite'), {
    updatedBy: TECH, updatedAt: new Date(), ...fields,
  });

  it('tech cannot check out without both a before and an after photo', async () => {
    await seedOnsite({ checkInAt: new Date(), photoCounts: { before: 1, after: 0 } });
    await assertFails(techUpdate({ checkOutAt: new Date() }));
    await seedOnsite({ checkInAt: new Date() });
    await assertFails(techUpdate({ checkOutAt: new Date() }));
  });

  it('only server-approved evidence for the currently assigned technician substitutes for photos', async () => {
    const pending = { status: 'pending', technicianEmail: TECH };
    await seedOnsite({ checkInAt: new Date(), photoException: pending });
    await assertFails(techUpdate({ checkOutAt: new Date(), photoException: { ...pending, status: 'approved' } }));
    await assertFails(updateDoc(doc(as.admin(), 'jobs/job-onsite'), { photoException: { ...pending, status: 'approved' } }));
    await assertFails(techUpdate({ checkOutAt: new Date() }));
    await seedOnsite({ checkInAt: new Date(), photoException: { status: 'approved', technicianEmail: OTHER_TECH } });
    await assertFails(techUpdate({ checkOutAt: new Date() }));
    await seedOnsite({ checkInAt: new Date(), photoException: { status: 'approved', technicianEmail: TECH } });
    await assertSucceeds(techUpdate({ checkOutAt: new Date() }));
    await assertSucceeds(techUpdate({ status: 'Ready for Signoff', signoffRequestedAt: new Date() }));
  });

  it('tech can check out once both a before and an after photo exist', async () => {
    await seedOnsite({ checkInAt: new Date(), photoCounts: { before: 2, after: 1 } });
    await assertSucceeds(techUpdate({ checkOutAt: new Date() }));
  });

  it('tech cannot request sign-off while a break is running', async () => {
    await seedOnsite({ checkInAt: new Date(Date.now() - 2 * HOUR), breaks: [{ startAt: new Date() }] });
    await assertFails(techUpdate({ status: 'Ready for Signoff', signoffRequestedAt: new Date() }));
  });

  it('tech can request sign-off after clocking back in from a break', async () => {
    const startAt = new Date(Date.now() - 31 * MIN);
    await seedOnsite({
      checkInAt: new Date(Date.now() - 2 * HOUR),
      breaks: [{ startAt, endAt: new Date(startAt.getTime() + 30 * MIN) }],
      photoCounts: { before: 1, after: 1 },
    });
    await assertSucceeds(techUpdate({ status: 'Ready for Signoff', signoffRequestedAt: new Date() }));
  });

  it('tech cannot request sign-off without both a before and an after photo', async () => {
    await seedOnsite({ checkInAt: new Date(Date.now() - 2 * HOUR), photoCounts: { before: 1, after: 0 } });
    await assertFails(techUpdate({ status: 'Ready for Signoff', signoffRequestedAt: new Date() }));
  });

  it('tech cannot request sign-off without a check-in', async () => {
    await seedOnsite({});
    await assertFails(techUpdate({ status: 'Ready for Signoff', signoffRequestedAt: new Date() }));
  });
});

describe('job message threads', () => {
  const newMessage = (overrides = {}) => ({
    text: 'Parking is at the loading dock', authorEmail: TECH, authorName: 'Tia', authorRole: 'tech',
    createdAt: serverTimestamp(), ...overrides,
  });
  const thread = (ctx, jobId = 'job-open') => collection(ctx, `jobs/${jobId}/messages`);

  it('admin and admin assistant read and post on an open migrated job', async () => {
    await assertSucceeds(getDocs(thread(as.admin())));
    await assertSucceeds(getDocs(thread(as.assistant())));
    await assertSucceeds(addDoc(thread(as.admin()), newMessage({ authorEmail: ADMIN, authorName: 'Ada', authorRole: 'admin' })));
    await assertSucceeds(addDoc(thread(as.assistant()), newMessage({ authorEmail: ASSISTANT, authorName: 'Ari', authorRole: 'adminAssistant' })));
  });

  it('admin assistant cannot read a completed job thread, matching the job itself', async () => {
    await assertFails(getDocs(thread(as.assistant(), 'job-done')));
  });

  it('assigned tech reads and posts on a migrated job', async () => {
    await assertSucceeds(getDocs(thread(as.tech())));
    await assertSucceeds(addDoc(thread(as.tech()), newMessage()));
  });

  it('assigned senior consultant reads and posts', async () => {
    await assertSucceeds(addDoc(thread(as.senior(), 'job-senior'), newMessage({ authorEmail: SENIOR, authorName: 'Sam', authorRole: 'seniorConsultant' })));
  });

  it('tech cannot read or post on a job that is not migrated, or on another tech\'s job', async () => {
    await assertFails(getDocs(thread(as.tech(), 'job-legacy')));
    await assertFails(addDoc(thread(as.tech(), 'job-legacy'), newMessage()));
    await assertFails(getDocs(thread(as.otherTech())));
    await assertFails(addDoc(thread(as.otherTech()), newMessage({ authorEmail: OTHER_TECH })));
  });

  it('clients and anonymous users cannot read or post', async () => {
    await assertFails(getDocs(thread(as.client())));
    await assertFails(getDocs(thread(as.anon())));
    await assertFails(addDoc(thread(as.client()), newMessage({ authorEmail: CLIENT, authorRole: 'client' })));
  });

  it('a post must match the signed-in author and role', async () => {
    await assertFails(addDoc(thread(as.tech()), newMessage({ authorEmail: ADMIN })));
    await assertFails(addDoc(thread(as.tech()), newMessage({ authorRole: 'admin' })));
  });

  it('a post must have text of 1 to 2000 characters and only the allowed fields', async () => {
    await assertFails(addDoc(thread(as.tech()), newMessage({ text: '' })));
    await assertFails(addDoc(thread(as.tech()), newMessage({ text: 'x'.repeat(2001) })));
    await assertSucceeds(addDoc(thread(as.tech()), newMessage({ text: 'x'.repeat(2000) })));
    await assertFails(addDoc(thread(as.tech()), newMessage({ extra: true })));
  });

  it('a post must use the server time, not a client timestamp', async () => {
    await assertFails(addDoc(thread(as.tech()), newMessage({ createdAt: new Date(Date.now() - 60 * 1000) })));
  });

  it('messages cannot be edited or deleted', async () => {
    await assertSucceeds(setDoc(doc(as.admin(), 'jobs/job-open/messages/m-edit'), newMessage({ authorEmail: ADMIN, authorRole: 'admin' })));
    await assertFails(updateDoc(doc(as.admin(), 'jobs/job-open/messages/m-edit'), { text: 'changed' }));
    await assertFails(deleteDoc(doc(as.admin(), 'jobs/job-open/messages/m-edit')));
  });

  it('a user records their own read marker only for a thread they can read', async () => {
    await assertSucceeds(setDoc(doc(as.tech(), 'users/tech-uid/messageReads/job-open'), { readAt: serverTimestamp() }));
    await assertFails(setDoc(doc(as.tech(), 'users/tech-uid/messageReads/job-legacy'), { readAt: serverTimestamp() }));
    await assertFails(setDoc(doc(as.tech(), 'users/tech-uid/messageReads/job-open'), { readAt: serverTimestamp(), extra: 1 }));
    await assertFails(setDoc(doc(as.tech(), 'users/tech-uid/messageReads/job-open'), { readAt: new Date() }));
  });

  it('read markers are private to their owner', async () => {
    await assertSucceeds(setDoc(doc(as.tech(), 'users/tech-uid/messageReads/job-open'), { readAt: serverTimestamp() }));
    await assertFails(getDoc(doc(as.otherTech(), 'users/tech-uid/messageReads/job-open')));
    await assertFails(setDoc(doc(as.otherTech(), 'users/tech-uid/messageReads/job-open'), { readAt: serverTimestamp() }));
  });
});

describe('client job chat', () => {
  const chat = (ctx, jobId = 'job-open') => collection(ctx, `jobs/${jobId}/clientMessages`);
  const newChat = (overrides = {}) => ({
    text: 'When will the technician arrive?', authorEmail: CLIENT, authorName: 'Acme', authorRole: 'client',
    createdAt: serverTimestamp(), ...overrides,
  });

  it('the customer and office staff read and post on the client thread', async () => {
    await assertSucceeds(getDocs(chat(as.client())));
    await assertSucceeds(addDoc(chat(as.client()), newChat()));
    await assertSucceeds(getDocs(chat(as.admin())));
    await assertSucceeds(addDoc(chat(as.admin()), newChat({ authorEmail: ADMIN, authorName: 'Ada', authorRole: 'admin' })));
    await assertSucceeds(addDoc(chat(as.assistant()), newChat({ authorEmail: ASSISTANT, authorName: 'Ari', authorRole: 'adminAssistant' })));
  });

  it('other customers, technicians, and anonymous users cannot read or post on the client thread', async () => {
    await assertFails(getDocs(chat(as.otherClient())));
    await assertFails(addDoc(chat(as.otherClient()), newChat({ authorEmail: OTHER_CLIENT })));
    await assertFails(getDocs(chat(as.tech())));
    await assertFails(addDoc(chat(as.tech()), newChat({ authorEmail: TECH, authorRole: 'tech' })));
    await assertFails(getDocs(chat(as.anon())));
  });

  it('admin assistant cannot use the client thread on a completed job', async () => {
    await assertFails(getDocs(chat(as.assistant(), 'job-done')));
  });

  it('a post must come from the signed-in author in their own role', async () => {
    await assertFails(addDoc(chat(as.client()), newChat({ authorRole: 'admin' })));
    await assertFails(addDoc(chat(as.client()), newChat({ authorEmail: ADMIN })));
    await assertFails(addDoc(chat(as.client()), newChat({ authorName: 'Someone Else' })));
    await assertSucceeds(addDoc(chat(as.client()), newChat({ authorName: CLIENT })));
  });

  it('a customer records a read marker for their own job only', async () => {
    await assertSucceeds(setDoc(doc(as.client(), 'users/client-uid/clientMessageReads/job-open'), { readAt: serverTimestamp() }));
    await assertFails(setDoc(doc(as.client(), 'users/client-uid/clientMessageReads/job-missing'), { readAt: serverTimestamp() }));
    await assertFails(setDoc(doc(as.client(), 'users/client-uid/clientMessageReads/job-open'), { readAt: new Date() }));
    await assertFails(setDoc(doc(as.otherClient(), 'users/client-uid/clientMessageReads/job-open'), { readAt: serverTimestamp() }));
  });
});

describe('sms consent records from the request form', () => {
  const CONSENT_TEXT = 'By checking this box, you agree to receive customer care SMS messages from Silicon Valley Smart Hands LLC at the phone number provided, including scheduling, job status, and notices of new chat messages about your service. Consent is not a condition of purchase. Msg & data rates may apply. Message frequency varies. Reply HELP for help or STOP to opt out.';
  const newConsent = (overrides = {}) => ({
    phone: '(408) 555-0100', smsConsent: true, version: 'v1.2', disclosure: CONSENT_TEXT,
    consentedAt: serverTimestamp(), recordedBy: CLIENT, source: 'ops-request-form', ...overrides,
  });

  it('a client records their own consent with the exact disclosure', async () => {
    await assertSucceeds(addDoc(collection(as.client(), 'smsConsents'), newConsent()));
  });

  it('staff cannot record consent on a client\'s behalf', async () => {
    await assertFails(addDoc(collection(as.assistant(), 'smsConsents'), newConsent({ recordedBy: ASSISTANT })));
    await assertFails(addDoc(collection(as.admin(), 'smsConsents'), newConsent({ recordedBy: ADMIN })));
  });

  it('a consent must match the current version, disclosure, author, and server time', async () => {
    await assertFails(addDoc(collection(as.client(), 'smsConsents'), newConsent({ version: 'v1.1' })));
    await assertFails(addDoc(collection(as.client(), 'smsConsents'), newConsent({ disclosure: 'Yes' })));
    await assertFails(addDoc(collection(as.client(), 'smsConsents'), newConsent({ recordedBy: ADMIN })));
    await assertFails(addDoc(collection(as.client(), 'smsConsents'), newConsent({ consentedAt: new Date(Date.now() - 60 * 1000) })));
    await assertFails(addDoc(collection(as.client(), 'smsConsents'), newConsent({ smsConsent: false })));
  });

  it('only admins read consent records; nobody edits them', async () => {
    await assertSucceeds(addDoc(collection(as.client(), 'smsConsents'), newConsent()));
    await assertSucceeds(getDocs(collection(as.admin(), 'smsConsents')));
    await assertFails(getDocs(collection(as.client(), 'smsConsents')));
    await assertFails(addDoc(collection(as.anon(), 'smsConsents'), newConsent({ recordedBy: 'nobody@test.dev' })));
  });
});

describe('website reviews moderation', () => {
  const pendingRef = () => doc(as.admin(), 'reviews/r-pending');

  it('admin reads pending reviews; others cannot', async () => {
    await assertSucceeds(getDoc(pendingRef()));
    await assertFails(getDoc(doc(as.client(), 'reviews/r-pending')));
    await assertFails(getDoc(doc(as.tech(), 'reviews/r-pending')));
    await assertFails(getDoc(doc(as.anon(), 'reviews/r-pending')));
  });

  it('nobody creates reviews directly; the website function does', async () => {
    await assertFails(setDoc(doc(as.client(), 'reviews/r-new'), { name: 'X', rating: 5, text: 'x', status: 'approved' }));
    await assertFails(setDoc(doc(as.admin(), 'reviews/r-new'), { name: 'X', rating: 5, text: 'x', status: 'approved' }));
  });

  it('admin approves or rejects, recording who and when', async () => {
    await assertSucceeds(updateDoc(pendingRef(), { status: 'approved', moderatedAt: serverTimestamp(), moderatedBy: ADMIN }));
    await assertSucceeds(updateDoc(doc(as.admin(), 'reviews/r-pending'), { status: 'rejected', moderatedAt: serverTimestamp(), moderatedBy: ADMIN }));
  });

  it('admin cannot change the review text or attribute a moderation to someone else', async () => {
    await assertFails(updateDoc(pendingRef(), { status: 'approved', text: 'Edited by staff', moderatedAt: serverTimestamp(), moderatedBy: ADMIN }));
    await assertFails(updateDoc(pendingRef(), { status: 'approved', moderatedAt: serverTimestamp(), moderatedBy: ASSISTANT }));
    await assertFails(updateDoc(pendingRef(), { status: 'published', moderatedAt: serverTimestamp(), moderatedBy: ADMIN }));
  });

  it('assistants and clients cannot moderate', async () => {
    await assertFails(updateDoc(doc(as.assistant(), 'reviews/r-pending'), { status: 'approved', moderatedAt: serverTimestamp(), moderatedBy: ASSISTANT }));
    await assertFails(updateDoc(doc(as.client(), 'reviews/r-pending'), { status: 'approved', moderatedAt: serverTimestamp(), moderatedBy: CLIENT }));
  });
});

describe('demo outbox', () => {
  const seedOutbox = () => testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'demoOutbox/o-client'), { channel: 'email', summary: 'En Route email', recipientUids: ['client-uid'], createdAt: new Date() });
    await setDoc(doc(db, 'demoOutbox/o-tech'), { channel: 'push', summary: 'Push: Dispatch', recipientUids: ['tech-uid'], createdAt: new Date() });
  });

  it('recipients read their own simulated sends; others do not', async () => {
    await seedOutbox();
    await assertSucceeds(getDoc(doc(as.client(), 'demoOutbox/o-client')));
    await assertSucceeds(getDocs(query(collection(as.client(), 'demoOutbox'), where('recipientUids', 'array-contains', 'client-uid'))));
    await assertFails(getDoc(doc(as.client(), 'demoOutbox/o-tech')));
    await assertFails(getDoc(doc(as.otherClient(), 'demoOutbox/o-client')));
    await assertFails(getDocs(collection(as.client(), 'demoOutbox')));
    await assertFails(getDoc(doc(as.anon(), 'demoOutbox/o-client')));
  });

  it('admin reads every entry', async () => {
    await seedOutbox();
    await assertSucceeds(getDocs(collection(as.admin(), 'demoOutbox')));
  });

  it('no client role writes, edits, or deletes entries, admin included', async () => {
    await seedOutbox();
    const entry = { channel: 'payment', summary: 'Forged', recipientUids: ['client-uid'], createdAt: new Date() };
    await assertFails(setDoc(doc(as.admin(), 'demoOutbox/forged'), entry));
    await assertFails(setDoc(doc(as.client(), 'demoOutbox/forged'), entry));
    await assertFails(updateDoc(doc(as.client(), 'demoOutbox/o-client'), { summary: 'changed' }));
    await assertFails(deleteDoc(doc(as.admin(), 'demoOutbox/o-client')));
  });
});

describe('client companies', () => {
  // Everything here was requested by the manager, except what another company owns.
  const own = { clientEmail: MANAGER, companyId: 'acme', companyName: 'Acme', billingMigrated: true, invoiceSent: false, clientSignedOff: false };
  beforeEach(() => testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    const docs = {
      'jobs/co-open': { ...own, status: 'Assigned' },
      'jobs/co-ready': { ...own, status: 'Ready for Signoff' },
      'jobs/co-done': { ...own, status: 'Completed', invoiceSent: true },
      'jobs/co-other': { ...own, companyId: 'globex', clientEmail: OUTSIDER, status: 'Assigned' },
      // Under the member's email but owned by another company
      'jobs/co-moved': { ...own, companyId: 'globex', clientEmail: MEMBER, status: 'Assigned' },
      'jobs/co-done/payments/p1': { amount: 10, method: 'card', voided: false },
      'jobBilling/co-done': { serviceFee: 100 },
      'quotes/co-quote': { clientEmail: MANAGER, companyId: 'acme', status: 'Sent' },
      'rescheduleRequests/co-req': { jobId: 'co-open', clientEmail: MANAGER, companyId: 'acme', status: 'Open' },
    };
    for (const [path, data] of Object.entries(docs)) await setDoc(doc(db, path), data);
  }));
  const companyJobs = (ctx, companyId, ...more) => getDocs(query(collection(ctx, 'jobs'), where('companyId', '==', companyId), ...more));
  const signOff = (by) => ({ clientSignedOff: true, updatedBy: by, updatedAt: new Date() });

  it('everyone at the company lists and opens its jobs', async () => {
    for (const ctx of [as.manager(), as.member()]) {
      const snap = await assertSucceeds(companyJobs(ctx, 'acme', where('status', '!=', 'Completed')));
      assert.deepEqual(snap.docs.map((d) => d.id).sort(), ['co-open', 'co-ready']);
      await assertSucceeds(companyJobs(ctx, 'acme', where('status', '==', 'Completed')));
      await assertSucceeds(getDoc(doc(ctx, 'jobs/co-open')));
      await assertSucceeds(getDocs(collection(ctx, 'jobs/co-open/photos')));
      await assertSucceeds(getDocs(collection(ctx, 'jobs/co-open/consumables')));
      await assertSucceeds(getDocs(collection(ctx, 'jobs/co-open/clientMessages')));
    }
  });

  it('other companies and clients without a company see none of it', async () => {
    for (const ctx of [as.outsider(), as.client()]) {
      await assertFails(companyJobs(ctx, 'acme'));
      await assertFails(getDoc(doc(ctx, 'jobs/co-open')));
      await assertFails(getDocs(collection(ctx, 'jobs/co-open/clientMessages')));
      await assertFails(getDoc(doc(ctx, 'quotes/co-quote')));
      await assertFails(getDoc(doc(ctx, 'jobBilling/co-done')));
      await assertFails(updateDoc(doc(ctx, 'jobs/co-ready'), signOff(OUTSIDER)));
    }
    await assertFails(getDoc(doc(as.member(), 'jobs/co-other')));
    await assertFails(getDoc(doc(as.member(), 'jobs/co-moved')));
  });

  it('an unverified email gets nothing', async () => {
    await assertFails(getDoc(doc(unverified('member-uid', 'client', MEMBER), 'jobs/co-open')));
  });

  it('removing someone from the company applies to their current sign-in', async () => {
    const ctx = as.member();
    await assertSucceeds(getDoc(doc(ctx, 'jobs/co-open')));
    await testEnv.withSecurityRulesDisabled((context) => setDoc(doc(context.firestore(), 'users/member-uid'), { email: MEMBER, role: 'client' }));
    await assertFails(getDoc(doc(ctx, 'jobs/co-ready')));
  });

  it('managers see quotes, billing and payments; team members do not', async () => {
    const sent = (ctx) => getDocs(query(collection(ctx, 'quotes'), where('companyId', '==', 'acme'), where('status', 'in', ['Sent', 'Accepted'])));
    await assertSucceeds(sent(as.manager()));
    await assertSucceeds(getDoc(doc(as.manager(), 'jobBilling/co-done')));
    await assertSucceeds(getDocs(collection(as.manager(), 'jobs/co-done/payments')));
    await assertFails(sent(as.member()));
    await assertFails(getDoc(doc(as.member(), 'quotes/co-quote')));
    await assertFails(getDoc(doc(as.member(), 'jobBilling/co-done')));
    await assertFails(getDocs(collection(as.member(), 'jobs/co-done/payments')));
  });

  it('managers sign off under their own name only; team members cannot', async () => {
    await assertFails(updateDoc(doc(as.member(), 'jobs/co-ready'), signOff(MEMBER)));
    await assertFails(updateDoc(doc(as.manager(), 'jobs/co-ready'), signOff(MEMBER)));
    await assertFails(updateDoc(doc(as.manager(), 'jobs/co-ready'), { ...signOff(MANAGER), clientSignedOffBy: MEMBER }));
    await assertSucceeds(updateDoc(doc(as.manager(), 'jobs/co-ready'), signOff(MANAGER)));
  });

  it('a member requests work under their own email, for their own company', async () => {
    const request = (overrides) => newJob({ createdByRole: 'client', clientEmail: MEMBER, updatedBy: MEMBER, companyId: 'acme', ...overrides });
    await assertSucceeds(setDoc(doc(as.member(), 'jobs/co-new'), request()));
    await assertFails(setDoc(doc(as.member(), 'jobs/co-new-2'), request({ companyId: 'globex' })));
    await assertFails(setDoc(doc(as.member(), 'jobs/co-new-3'), request({ clientEmail: MANAGER })));
    await assertFails(setDoc(doc(as.member(), 'jobs/co-new-4'), request({ updatedBy: MANAGER })));
  });

  it('a member asks for a new time on a colleague\'s job, and the company sees the request', async () => {
    const request = (overrides) => ({
      jobId: 'co-open', clientEmail: MEMBER, companyId: 'acme', note: 'Friday please', status: 'Open', createdAt: new Date(), createdBy: MEMBER, ...overrides,
    });
    await assertSucceeds(setDoc(doc(as.member(), 'rescheduleRequests/co-new'), request()));
    await assertFails(setDoc(doc(as.member(), 'rescheduleRequests/co-new-2'), request({ createdBy: MANAGER })));
    await assertFails(setDoc(doc(as.member(), 'rescheduleRequests/co-new-3'), request({ companyId: 'globex' })));
    await assertFails(setDoc(doc(as.member(), 'rescheduleRequests/co-new-4'), request({ jobId: 'co-other' })));
    const forJob = (ctx) => getDocs(query(collection(ctx, 'rescheduleRequests'), where('companyId', '==', 'acme'), where('jobId', '==', 'co-open')));
    await assertSucceeds(forJob(as.manager()));
    await assertFails(forJob(as.outsider()));
  });

  it('messages carry the writer\'s own name', async () => {
    const message = (overrides) => ({ text: 'Hi', authorEmail: MEMBER, authorName: 'Max Member', authorRole: 'client', createdAt: serverTimestamp(), ...overrides });
    const thread = collection(as.member(), 'jobs/co-open/clientMessages');
    await assertSucceeds(addDoc(thread, message()));
    await assertFails(addDoc(thread, message({ authorName: 'Mia Manager' })));
    await assertFails(addDoc(thread, message({ authorEmail: MANAGER })));
  });

  it('clients cannot change their own company or access, or write company records', async () => {
    await assertFails(updateDoc(doc(as.member(), 'users/member-uid'), { companyAccess: 'manager' }));
    await assertFails(updateDoc(doc(as.member(), 'users/member-uid'), { companyId: 'globex' }));
    await assertFails(setDoc(doc(as.manager(), 'companies/mine'), { name: 'Mine' }));
    await assertFails(getDocs(collection(as.manager(), 'companies')));
    await assertFails(setDoc(doc(as.admin(), 'companies/mine'), { name: 'Mine' }));
    await assertSucceeds(getDocs(collection(as.admin(), 'companies')));
  });

  it('staff can keep editing a draft quote after the company is stamped on it', async () => {
    await testEnv.withSecurityRulesDisabled((context) => setDoc(doc(context.firestore(), 'quotes/co-draft'), {
      client: 'Acme', clientEmail: MANAGER, lines: [{ description: 'x', qty: 1, unitPrice: 1 }], serviceFee: 0, status: 'Draft',
      validUntil: new Date(Date.now() + 86400000), createdBy: ASSISTANT, updatedBy: ASSISTANT, companyId: 'acme', companyName: 'Acme',
    }));
    await assertSucceeds(updateDoc(doc(as.assistant(), 'quotes/co-draft'), { serviceFee: 5, updatedBy: ASSISTANT }));
  });
});

describe('secure attachment records', () => {
  const id = 'abcdefghijklmnopqrst';
  const path = (jobId, uid) => `jobs/${jobId}/attachments/${uid}/${id}`;
  const record = (jobId, uid, email, role, extra = {}) => ({
    name: 'migration.pdf', path: path(jobId, uid), size: 11 * 1024 * 1024,
    type: 'application/pdf', uploadedAt: serverTimestamp(), uploadedBy: email,
    uploaderUid: uid, uploaderRole: role, ...extra,
  });
  const add = (ctx, jobId, uid, email, role, extra) =>
    setDoc(doc(ctx, 'jobs', jobId, 'files', id), record(jobId, uid, email, role, extra));

  beforeEach(() => testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'jobs/job-company'), {
      clientEmail: MANAGER, companyId: 'acme', companyName: 'Acme', assignedTechEmail: TECH,
      status: 'Assigned', billingMigrated: true, invoiceSent: false,
    });
  }));

  it('both company roles and assistant can add a path-only attachment and read it', async () => {
    await assertSucceeds(add(as.manager(), 'job-company', 'manager-uid', MANAGER, 'client'));
    await assertSucceeds(getDoc(doc(as.member(), 'jobs/job-company/files', id)));
    await assertFails(getDoc(doc(as.outsider(), 'jobs/job-company/files', id)));
    await assertFails(updateDoc(doc(as.manager(), 'jobs/job-company/files', id), { name: 'renamed.pdf' }));
    await assertFails(deleteDoc(doc(as.member(), 'jobs/job-company/files', id)));
    await assertFails(deleteDoc(doc(as.manager(), 'jobs/job-company/files', id)));
    await assertFails(deleteDoc(doc(as.tech(), 'jobs/job-company/files', id)));
    // New files can only be removed through the authenticated admin callable.
    await assertFails(deleteDoc(doc(as.admin(), 'jobs/job-company/files', id)));
    await assertSucceeds(add(as.assistant(), 'job-open', 'assistant-uid', ASSISTANT, 'adminAssistant'));
  });

  it('team member can create on own company job but not a different company', async () => {
    await assertSucceeds(add(as.member(), 'job-company', 'member-uid', MEMBER, 'client'));
    await assertFails(add(as.outsider(), 'job-company', 'outsider-uid', OUTSIDER, 'client'));
    await assertFails(add(as.member(), 'job-open', 'member-uid', MEMBER, 'client'));
  });

  it('rejects unverified, forged object paths, uploader identities, URL injection, types and size', async () => {
    const client = as.client();
    const addClient = (extra) => add(client, 'job-open', 'client-uid', CLIENT, 'client', extra);
    await assertFails(add(as.unverifiedClient(), 'job-open', 'client-uid', CLIENT, 'client'));
    await assertFails(addClient({ path: 'jobs/job-company/attachments/member-uid/' + id }));
    await assertFails(addClient({ uploadedBy: ADMIN }));
    await assertFails(addClient({ uploaderRole: 'admin' }));
    await assertFails(addClient({ url: 'https://example.com/injected' }));
    await assertFails(addClient({ size: 25 * 1024 * 1024 }));
    await assertFails(addClient({ type: 'text/html' }));
    await assertSucceeds(addClient({}));
  });

  it('non-admins cannot add to completed or invoiced jobs or affect photo counts', async () => {
    await assertFails(add(as.client(), 'job-done', 'client-uid', CLIENT, 'client'));
    await assertFails(add(as.client(), 'job-invoiced', 'client-uid', CLIENT, 'client'));
    await assertFails(add(as.assistant(), 'job-done', 'assistant-uid', ASSISTANT, 'adminAssistant'));
    await assertFails(add(as.otherTech(), 'job-open', 'other-tech-uid', OTHER_TECH, 'tech'));
    await assertFails(updateDoc(doc(as.client(), 'jobs/job-open'), { photoCounts: { before: 1, after: 1 } }));
  });
});

describe('website intake is private to management', () => {
  it('staff can read, only the server can write; clients and technicians cannot see unverified requests', async () => {
    await testEnv.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), 'websiteIntakes/test'), { email: CLIENT, status: 'Pending review' });
      await setDoc(doc(context.firestore(), 'websiteIntakeStats/summary'), { received: 1 });
    });
    for (const staff of [as.admin(), as.assistant()]) {
      await assertSucceeds(getDoc(doc(staff, 'websiteIntakes/test')));
      await assertSucceeds(getDocs(collection(staff, 'websiteIntakes')));
      await assertSucceeds(getDoc(doc(staff, 'websiteIntakeStats/summary')));
      await assertFails(updateDoc(doc(staff, 'websiteIntakes/test'), { status: 'Approved' }));
      await assertFails(updateDoc(doc(staff, 'websiteIntakes/test'), { 'delivery.customer.state': 'retry', deliveryDueAt: 123 }));
    }
    for (const user of [as.client(), as.manager(), as.tech(), as.anon()]) {
      await assertFails(getDoc(doc(user, 'websiteIntakes/test')));
      await assertFails(getDoc(doc(user, 'websiteIntakeStats/summary')));
      await assertFails(setDoc(doc(user, 'websiteIntakes/forged'), { status: 'Approved' }));
    }
  });
});

describe('private company billing contact separation', () => {
  beforeEach(() => testEnv.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, 'companies/acme'), { name: 'Acme', contactProfile: { verified: true, billingEmail: 'ap@example.invalid' } });
    await setDoc(doc(db, 'jobs/private-invoice'), { clientEmail: MEMBER, companyId: 'acme', status: 'Completed', billingMigrated: true, invoiceSent: true });
    await setDoc(doc(db, 'jobBilling/private-invoice'), { serviceFee: 100, billingSnapshot: { companyId: 'acme', clientEmail: MEMBER, billingEmail: 'ap@example.invalid' } });
    await setDoc(doc(db, 'jobs/no-billing-yet'), { clientEmail: MEMBER, companyId: 'acme', status: 'Pending', billingMigrated: true, invoiceSent: false });
    await setDoc(doc(db, 'websiteIntakeBilling/suggestion'), { billingEmail: 'unverified@example.invalid', verified: false });
  }));

  it('keeps company contacts and public suggestions admin-only, server-write-only', async () => {
    for (const ctx of [as.member(), as.manager(), as.outsider(), as.tech(), as.assistant(), as.anon()]) {
      await assertFails(getDoc(doc(ctx, 'companies/acme')));
      await assertFails(getDoc(doc(ctx, 'websiteIntakeBilling/suggestion')));
    }
    await assertSucceeds(getDoc(doc(as.admin(), 'companies/acme')));
    await assertSucceeds(getDoc(doc(as.admin(), 'websiteIntakeBilling/suggestion')));
    await assertFails(updateDoc(doc(as.admin(), 'companies/acme'), { contactProfile: { billingEmail: 'changed@example.invalid' } }));
    await assertFails(setDoc(doc(as.admin(), 'websiteIntakeBilling/new'), { verified: true }));
  });

  it('preserves manager access and denies member, technician and assistant access to billing snapshots', async () => {
    await assertSucceeds(getDoc(doc(as.manager(), 'jobBilling/private-invoice')));
    await assertSucceeds(getDoc(doc(as.manager(), 'jobBilling/no-billing-yet')));
    for (const ctx of [as.member(), as.outsider(), as.tech(), as.assistant()]) {
      await assertFails(getDoc(doc(ctx, 'jobBilling/private-invoice')));
    }
    await assertFails(updateDoc(doc(as.manager(), 'jobBilling/private-invoice'), { billingSnapshot: { companyId: 'acme' } }));
    await assertFails(updateDoc(doc(as.admin(), 'jobBilling/private-invoice'), { billingSnapshot: { companyId: 'acme' } }));
    await assertFails(setDoc(doc(as.admin(), 'jobBilling/new'), { billingOverride: { verified: true } }));
    await assertFails(setDoc(doc(as.admin(), 'jobBilling/new-delivery'), { billingDeliveryOverride: { verified: true } }));
    await assertFails(updateDoc(doc(as.admin(), 'jobBilling/private-invoice'), { billingDeliveryOverride: { verified: true } }));
    await assertFails(updateDoc(doc(as.manager(), 'jobBilling/private-invoice'), { billingDeliveryOverride: { verified: true } }));
    await assertFails(updateDoc(doc(as.admin(), 'jobBilling/private-invoice'), { billingDeliveryRevision: 1 }));
    await assertSucceeds(updateDoc(doc(as.admin(), 'jobBilling/private-invoice'), { updatedAt: new Date() }));
  });

  it('a reassociated job does not grant another company access to the original snapshot', async () => {
    await testEnv.withSecurityRulesDisabled(context => updateDoc(doc(context.firestore(), 'jobs/private-invoice'), { companyId: 'globex', clientEmail: OUTSIDER }));
    await assertFails(getDoc(doc(as.outsider(), 'jobBilling/private-invoice')));
  });
  it('legacy delivery details cannot leak across a changed company association', async () => {
    await testEnv.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      await setDoc(doc(db, 'jobs/legacy-delivery'), { clientEmail: OUTSIDER, companyId: 'globex', status: 'Completed', billingMigrated: true, invoiceSent: true });
      await setDoc(doc(db, 'jobBilling/legacy-delivery'), { serviceFee: 100, billingDeliveryOverride: { verified: true, companyId: 'acme', billingEmail: 'ap@example.invalid' } });
    });
    await assertFails(getDoc(doc(as.outsider(), 'jobBilling/legacy-delivery')));
    await assertSucceeds(getDoc(doc(as.admin(), 'jobBilling/legacy-delivery')));
  });
});

describe('lead follow-up state is server-only', () => {
  it('denies direct reads and writes for all roles, including admins', async () => {
    const paths = ['leadFollowups/intake_fictional', 'leadPipelineDaily/latest'];
    await testEnv.withSecurityRulesDisabled(async context => {
      for (const path of paths) await setDoc(doc(context.firestore(), path), { revision: 1 });
    });
    for (const ctx of [as.admin(), as.assistant(), as.manager(), as.member(), as.tech(), as.anon()]) {
      for (const path of paths) {
        await assertFails(getDoc(doc(ctx, path)));
        await assertFails(updateDoc(doc(ctx, path), { revision: 2 }));
        await assertFails(deleteDoc(doc(ctx, path)));
      }
      await assertFails(setDoc(doc(ctx, 'leadFollowups/forged'), { revision: 1 }));
    }
  });
});

describe('immutable issued invoice dates', () => {
  it('allows the admin to set a date pair once, then prevents date changes', async () => {
    const invoiceIssuedAt = new Date('2026-12-22T18:00:00Z');
    const invoiceDueAt = new Date('2027-01-22T07:59:59.999Z');
    const adminRef = doc(as.admin(), 'jobs/job-open');
    await assertFails(updateDoc(adminRef, { invoiceIssuedAt }));
    await assertFails(updateDoc(doc(as.tech(), 'jobs/job-open'), { invoiceSent: true, invoiceIssuedAt, invoiceDueAt }));
    await assertSucceeds(updateDoc(adminRef, { invoiceSent: true, invoiceIssuedAt, invoiceDueAt }));
    await assertFails(updateDoc(adminRef, { invoiceDueAt: new Date('2027-02-02T00:00:00Z') }));
    await assertSucceeds(updateDoc(adminRef, { details: 'Non-billing edit' }));
  });
});

describe('consolidated project billing', () => {
  it('rejects browser-authored links and prevents child invoice and fee changes', async () => {
    await assertFails(updateDoc(doc(as.admin(), 'jobs/job-open'), { invoiceParentId: 'job-ready' }));
    await testEnv.withSecurityRulesDisabled(async context => {
      await updateDoc(doc(context.firestore(), 'jobs/job-open'), { invoiceParentId: 'job-ready', companyId: 'acme' });
      await updateDoc(doc(context.firestore(), 'jobs/job-ready'), { invoiceChildIds: ['job-open'], companyId: 'acme' });
    });
    await assertFails(updateDoc(doc(as.admin(), 'jobs/job-open'), { invoiceSent: true, invoicePdfPath:'invoices/job-open.pdf' }));
    await assertFails(setDoc(doc(as.admin(), 'jobBilling/job-open'), { serviceFee: 99 }, { merge:true }));
    await assertFails(updateDoc(doc(as.admin(), 'jobs/job-open'), { status:'Completed', adminSignedOff:true }));
    await assertFails(deleteDoc(doc(as.admin(), 'jobs/job-open')));
    await assertFails(updateDoc(doc(as.admin(), 'jobs/job-ready'), { invoiceSent:true, invoicePdfPath:'invoices/job-ready.pdf' }));
  });
});
