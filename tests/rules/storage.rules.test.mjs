import { after, before, beforeEach, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import { getBytes, ref, uploadBytes, deleteObject } from 'firebase/storage';

const ADMIN = 'admin@test.dev';
const ASSISTANT = 'assistant@test.dev';
const TECH = 'tech@test.dev';
const OTHER_TECH = 'other-tech@test.dev';
const CLIENT = 'client@test.dev';
const OTHER_CLIENT = 'other-client@test.dev';

const JOB_FIELDS = { client: 'Acme', clientEmail: CLIENT, assignedTechEmail: TECH, status: 'Assigned', billingMigrated: true, invoiceSent: false };
const USERS = {
  'client-uid': {},
  'manager-uid': { companyId: 'acme', companyAccess: 'manager' },
  'member-uid': { companyId: 'acme', companyAccess: 'member' },
  'outsider-uid': { companyId: 'globex', companyAccess: 'manager' },
};
const JOBS = {
  'job-company': { ...JOB_FIELDS, clientEmail: 'manager@acme.dev', companyId: 'acme' },
  'job-open': JOB_FIELDS,
  'job-invoiced': { ...JOB_FIELDS, invoiceSent: true },
  'job-done': { ...JOB_FIELDS, status: 'Completed', invoiceSent: true },
  'job-legacy': { ...JOB_FIELDS, billingMigrated: false },
};

const FILE_PATHS = ['jobs/job-company/seed.jpg', 'jobs/job-open/seed.jpg', 'jobs/job-done/seed.jpg', 'jobs/job-legacy/seed.jpg'];
const bytes = (size = 16) => new Uint8Array(size);

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    // Must match the emulators:exec --project; storage rules' firestore.get resolves against it
    projectId: 'demo-smart-hands-ops',
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules: readFileSync('firestore.rules', 'utf8'),
    },
    storage: {
      host: '127.0.0.1',
      port: 9199,
      rules: readFileSync('storage.rules', 'utf8'),
    },
  });
});

after(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.clearStorage();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [id, data] of Object.entries(JOBS)) {
      await setDoc(doc(db, 'jobs', id), data);
    }
    for (const [id, data] of Object.entries(USERS)) {
      await setDoc(doc(db, 'users', id), { role: 'client', ...data });
    }
    for (const path of FILE_PATHS) {
      await uploadBytes(ref(ctx.storage(), path), bytes());
    }
  });
});

const staff = (role, email, verified = true) => testEnv.authenticatedContext(`${role}-uid`, {
  role, email, email_verified: verified,
});

describe('job media within a client company', () => {
  const read = (uid, verified = true) => getBytes(ref(testEnv.authenticatedContext(uid, {
    role: 'client', email: `${uid}@acme.dev`, email_verified: verified,
  }).storage(), 'jobs/job-company/seed.jpg'));

  it('everyone at the company can read it, and nobody else', async () => {
    await assertSucceeds(read('manager-uid'));
    await assertSucceeds(read('member-uid'));
    await assertFails(read('member-uid', false));
    await assertFails(read('outsider-uid'));
    await assertFails(read('client-uid'));
  });
});

describe('job media uploads', () => {
  it('admin can upload to any job', async () => {
    const storage = staff('admin', ADMIN).storage();
    await assertSucceeds(uploadBytes(ref(storage, 'jobs/job-invoiced/before-1.jpg'), bytes()));
  });

  it('assigned verified tech can upload to an open job', async () => {
    const storage = staff('tech', TECH).storage();
    await assertSucceeds(uploadBytes(ref(storage, 'jobs/job-open/before-1.jpg'), bytes()));
  });

  it('assigned tech cannot upload after the job is invoiced', async () => {
    const storage = staff('tech', TECH).storage();
    await assertFails(uploadBytes(ref(storage, 'jobs/job-invoiced/before-1.jpg'), bytes()));
  });

  it('assigned tech cannot upload to a job that has not been migrated to billing', async () => {
    const storage = staff('tech', TECH).storage();
    await assertFails(uploadBytes(ref(storage, 'jobs/job-legacy/before-1.jpg'), bytes()));
  });

  it('unassigned tech cannot upload', async () => {
    const storage = staff('tech', OTHER_TECH).storage();
    await assertFails(uploadBytes(ref(storage, 'jobs/job-open/before-1.jpg'), bytes()));
  });

  it('unverified assigned tech cannot upload', async () => {
    const storage = staff('tech', TECH, false).storage();
    await assertFails(uploadBytes(ref(storage, 'jobs/job-open/before-1.jpg'), bytes()));
  });

  it('admin assistant cannot upload', async () => {
    const storage = staff('adminAssistant', ASSISTANT).storage();
    await assertFails(uploadBytes(ref(storage, 'jobs/job-open/before-1.jpg'), bytes()));
  });

  it('client cannot upload to their own job', async () => {
    const storage = staff('client', CLIENT).storage();
    await assertFails(uploadBytes(ref(storage, 'jobs/job-open/before-1.jpg'), bytes()));
  });

  it('rejects files of 10 MB or more', async () => {
    const storage = staff('admin', ADMIN).storage();
    await assertFails(uploadBytes(ref(storage, 'jobs/job-open/big.bin'), bytes(10 * 1024 * 1024)));
  });

  it('assigned tech cannot delete media after invoicing', async () => {
    const storage = staff('tech', TECH).storage();
    await assertFails(deleteObject(ref(storage, 'jobs/job-done/seed.jpg')));
  });

  it('assigned tech can delete media on an open job', async () => {
    const storage = staff('tech', TECH).storage();
    await assertSucceeds(deleteObject(ref(storage, 'jobs/job-open/seed.jpg')));
  });
});

describe('job media reads', () => {
  it('admin can read any job file', async () => {
    const storage = staff('admin', ADMIN).storage();
    await assertSucceeds(getBytes(ref(storage, 'jobs/job-done/seed.jpg')));
  });

  it('assigned client can read their own job file', async () => {
    const storage = staff('client', CLIENT).storage();
    await assertSucceeds(getBytes(ref(storage, 'jobs/job-open/seed.jpg')));
  });

  it('other client cannot read the job file', async () => {
    const storage = staff('client', OTHER_CLIENT).storage();
    await assertFails(getBytes(ref(storage, 'jobs/job-open/seed.jpg')));
  });

  it('unauthenticated user cannot read job files', async () => {
    const storage = testEnv.unauthenticatedContext().storage();
    await assertFails(getBytes(ref(storage, 'jobs/job-open/seed.jpg')));
  });

  it('assigned tech can read a migrated job file', async () => {
    const storage = staff('tech', TECH).storage();
    await assertSucceeds(getBytes(ref(storage, 'jobs/job-open/seed.jpg')));
  });

  it('assigned tech cannot read a job that has not been migrated', async () => {
    const storage = staff('tech', TECH).storage();
    await assertFails(getBytes(ref(storage, 'jobs/job-legacy/seed.jpg')));
  });

  it('admin assistant can read an open job file but not a completed one', async () => {
    const storage = staff('adminAssistant', ASSISTANT).storage();
    await assertSucceeds(getBytes(ref(storage, 'jobs/job-open/seed.jpg')));
    await assertFails(getBytes(ref(storage, 'jobs/job-done/seed.jpg')));
  });
});

describe('active content and profile photos', () => {
  const html = { contentType: 'text/html' };
  const jpeg = { contentType: 'image/jpeg' };

  it('admin cannot upload active content to a job', async () => {
    const storage = staff('admin', ADMIN).storage();
    await assertFails(uploadBytes(ref(storage, 'jobs/job-open/page.html'), bytes(), html));
    await assertFails(uploadBytes(ref(storage, 'jobs/job-open/drawing.svg'), bytes(), { contentType: 'image/svg+xml' }));
  });

  it('admin can upload a PDF to a job', async () => {
    const storage = staff('admin', ADMIN).storage();
    await assertSucceeds(uploadBytes(ref(storage, 'jobs/job-open/report.pdf'), bytes(), { contentType: 'application/pdf' }));
  });

  it('user uploads an image as their own profile photo', async () => {
    const storage = staff('client', CLIENT).storage();
    await assertSucceeds(uploadBytes(ref(storage, 'users/client-uid/profile-photo'), bytes(), jpeg));
  });

  it('user cannot upload a non-image as a profile photo', async () => {
    const storage = staff('client', CLIENT).storage();
    await assertFails(uploadBytes(ref(storage, 'users/client-uid/profile-photo'), bytes(), html));
  });

  it('user cannot write another user profile photo', async () => {
    const storage = staff('client', CLIENT).storage();
    await assertFails(uploadBytes(ref(storage, 'users/tech-uid/profile-photo'), bytes(), jpeg));
  });

  it('verified role holder reads a profile photo', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await uploadBytes(ref(ctx.storage(), 'users/tech-uid/profile-photo'), bytes(), jpeg);
    });
    await assertSucceeds(getBytes(ref(staff('client', OTHER_CLIENT).storage(), 'users/tech-uid/profile-photo')));
  });

  it('unverified user cannot read a profile photo', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await uploadBytes(ref(ctx.storage(), 'users/tech-uid/profile-photo'), bytes(), jpeg);
    });
    await assertFails(getBytes(ref(staff('client', OTHER_CLIENT, false).storage(), 'users/tech-uid/profile-photo')));
  });

  it('signed-in user without a role cannot read a profile photo', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await uploadBytes(ref(ctx.storage(), 'users/tech-uid/profile-photo'), bytes(), jpeg);
    });
    const storage = testEnv.authenticatedContext('norole-uid', { email: 'norole@test.dev', email_verified: true }).storage();
    await assertFails(getBytes(ref(storage, 'users/tech-uid/profile-photo')));
  });
});

describe('secure job document uploads', () => {
  const id = 'abcdefghijklmnopqrst';
  const path = (jobId, uid) => `jobs/${jobId}/attachments/${uid}/${id}`;
  const pdf = { contentType: 'application/pdf', contentDisposition: 'attachment' };
  const companyUser = (uid, verified = true) => testEnv.authenticatedContext(uid, {
    role: 'client', email: `${uid}@acme.dev`, email_verified: verified,
  }).storage();
  const upload = (storage, jobId, uid, data = bytes(), metadata = pdf) => uploadBytes(ref(storage, path(jobId, uid)), data, metadata);

  it('manager and member upload documents on their own company job; staff and assigned technician can also upload', async () => {
    await assertSucceeds(upload(companyUser('manager-uid'), 'job-company', 'manager-uid'));
    await assertSucceeds(upload(companyUser('member-uid'), 'job-company', 'member-uid'));
    await assertSucceeds(upload(staff('adminAssistant', ASSISTANT).storage(), 'job-company', 'adminAssistant-uid'));
    await assertSucceeds(upload(staff('tech', TECH).storage(), 'job-company', 'tech-uid'));
    await assertSucceeds(upload(staff('admin', ADMIN).storage(), 'job-company', 'admin-uid'));
    await assertSucceeds(getBytes(ref(companyUser('member-uid'), path('job-company', 'manager-uid'))));
  });

  it('rejects cross-company, unverified, anonymous and impersonated uploads', async () => {
    await assertFails(upload(companyUser('outsider-uid'), 'job-company', 'outsider-uid'));
    await assertFails(upload(companyUser('member-uid', false), 'job-company', 'member-uid'));
    await assertFails(upload(companyUser('member-uid'), 'job-company', 'manager-uid'));
    await assertFails(upload(testEnv.unauthenticatedContext().storage(), 'job-company', 'member-uid'));
    await assertFails(upload(staff('tech', OTHER_TECH).storage(), 'job-company', 'tech-uid'));
  });

  it('denies non-admin uploads on invoiced/completed jobs and assistants on legacy jobs', async () => {
    await assertFails(upload(staff('client', CLIENT).storage(), 'job-invoiced', 'client-uid'));
    await assertFails(upload(staff('client', CLIENT).storage(), 'job-done', 'client-uid'));
    await assertFails(upload(staff('adminAssistant', ASSISTANT).storage(), 'job-done', 'adminAssistant-uid'));
    await assertFails(upload(staff('adminAssistant', ASSISTANT).storage(), 'job-legacy', 'adminAssistant-uid'));
  });

  it('allows 10–25 MB documents and rejects active content, empty or oversized files', async () => {
    const storage = staff('client', CLIENT).storage();
    await assertFails(upload(storage, 'job-open', 'client-uid', bytes(25 * 1024 * 1024)));
    await assertFails(upload(storage, 'job-open', 'client-uid', bytes(0)));
    await assertFails(upload(storage, 'job-open', 'client-uid', bytes(), { contentType: 'image/svg+xml' }));
    await assertFails(upload(storage, 'job-open', 'client-uid', bytes(), { contentType: 'application/zip' }));
    await assertSucceeds(upload(storage, 'job-open', 'client-uid', bytes(11 * 1024 * 1024)));
  });

  it('does not allow overwrites, registered document deletion or outsider downloads', async () => {
    const manager = companyUser('manager-uid');
    const member = companyUser('member-uid');
    // Use an independent object ID: the emulator clearStorage helper can leave an
    // earlier test's nested object visible to the resource-existence check.
    const immutableId = 'zyxwvutsrqponmlkjihg';
    const immutablePath = `jobs/job-company/attachments/manager-uid/${immutableId}`;
    const object = ref(manager, immutablePath);
    await assertSucceeds(uploadBytes(object, bytes(), pdf));
    await assertFails(uploadBytes(object, bytes(32), pdf));
    await assertSucceeds(getBytes(ref(member, immutablePath)));
    await assertFails(getBytes(ref(companyUser('outsider-uid'), immutablePath)));
    await assertFails(getBytes(ref(testEnv.unauthenticatedContext().storage(), immutablePath)));
    await testEnv.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'jobs/job-company/files', immutableId), { path: immutablePath }));
    await assertFails(deleteObject(object));
    await assertFails(deleteObject(ref(member, immutablePath)));
  });
});
