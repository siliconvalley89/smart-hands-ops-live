// Client companies: several people, each with their own login, share one company's jobs.
//   companies/{id}   { name, nameKey }
//   users/{uid}      companyId, companyName, companyAccess ('manager' | 'member')
//   jobs, quotes and rescheduleRequests carry companyId (and companyName), copied from the client
//   whose email is in clientEmail. firestore.rules and storage.rules apply the same access rules.
// A client with no company sees only records under their own email.
const { FieldValue } = require('firebase-admin/firestore');
const { normalizeEmail } = require('./emails');

const COMPANY_ACCESS = Object.freeze(['manager', 'member']);
const COMPANY_RECORDS = Object.freeze(['jobs', 'quotes', 'rescheduleRequests']);
const NAME_MAX = 120;
const BATCH_LIMIT = 400;

const cleanName = (value) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');

// { companyName: '' } means no company.
function parseCompany(data) {
  const companyName = cleanName(data?.companyName);
  if (!companyName) return { companyName: '', companyAccess: '' };
  if (companyName.length > NAME_MAX) return { error: `Company name must be ${NAME_MAX} characters or fewer.` };
  const companyAccess = data?.companyAccess || 'manager';
  if (!COMPANY_ACCESS.includes(companyAccess)) return { error: 'Choose a valid company access level.' };
  return { companyName, companyAccess };
}

// Managers, and clients with no company, can sign off, accept quotes, pay and see invoices.
const canApprove = (user) => user?.companyAccess !== 'member';

const ownsRecord = (user, email, record) => (
  user?.companyId ? record.companyId === user.companyId : Boolean(email) && record.clientEmail === email
);

// Finds the company by name (ignoring case) or creates it, so one name is never two companies.
async function findOrCreateCompany(db, name, createdBy) {
  const companies = db.collection('companies');
  const nameKey = name.toLowerCase();
  return db.runTransaction(async (tx) => {
    const existing = await tx.get(companies.where('nameKey', '==', nameKey).limit(1));
    if (!existing.empty) return { companyId: existing.docs[0].id, companyName: existing.docs[0].get('name'), created: false };
    const ref = companies.doc();
    tx.set(ref, { name, nameKey, createdBy, createdAt: FieldValue.serverTimestamp() });
    return { companyId: ref.id, companyName: name, created: true };
  });
}

const companyFields = (company) => (company
  ? { companyId: company.companyId, companyName: company.companyName }
  : { companyId: FieldValue.delete(), companyName: FieldValue.delete() });

const hasCompany = (snap, company) => (
  (snap.get('companyId') || '') === (company?.companyId || '') && (snap.get('companyName') || '') === (company?.companyName || '')
);

// Puts one job or quote under its client's company. A new record keeps the company it was created
// with when the client has no login; once its client email changes, only the new client counts.
async function syncRecordCompany(db, ref, { created }) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const email = snap.get('clientEmail');
    const users = email ? (await tx.get(db.collection('users').where('email', '==', email).limit(1))).docs : [];
    const user = users[0]?.data();
    const company = user?.role === 'client' && user.companyId ? { companyId: user.companyId, companyName: user.companyName || '' } : null;
    if (!user && created) return false;
    if (hasCompany(snap, company)) return false;
    tx.update(ref, companyFields(company));
    return true;
  });
}

// Moves everything requested under this client's email to their company (null: to no company).
// Reads every record's email, because older ones may be saved with capitals or stray spaces that a
// query would miss; those are corrected too, since the rules compare emails exactly.
async function syncClientRecords(db, email, company) {
  const clientEmail = normalizeEmail(email);
  if (!clientEmail) return { jobs: 0, moved: 0 };
  const snaps = await Promise.all(COMPANY_RECORDS.map((name) => db.collection(name).select('clientEmail', 'companyId', 'companyName').get()));
  const [jobs, ...others] = snaps.map((snap) => snap.docs.filter((doc) => normalizeEmail(doc.get('clientEmail')) === clientEmail));
  const changed = [...jobs, ...others.flat()].filter((doc) => doc.get('clientEmail') !== clientEmail || !hasCompany(doc, company));
  for (let i = 0; i < changed.length; i += BATCH_LIMIT) {
    const batch = db.batch();
    changed.slice(i, i + BATCH_LIMIT).forEach((doc) => batch.update(doc.ref, { clientEmail, ...companyFields(company) }));
    await batch.commit();
  }
  return { jobs: jobs.length, moved: changed.length };
}

module.exports = {
  COMPANY_ACCESS, parseCompany, canApprove, ownsRecord, findOrCreateCompany, companyFields, syncRecordCompany, syncClientRecords,
};
