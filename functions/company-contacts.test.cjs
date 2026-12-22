// Synthetic tests only. No Firebase project, no credentials and no outbound traffic.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { parseContactProfile, parseBillingContact, parseDeliveryContact, readContactContext, notificationRecipients, invoiceIdentityMatches, effectiveBillingContext, effectiveDeliveryContext, snapshotForInvoice } = require('./companyContacts');
const { validateWebsiteIntake, canonicalIntake, splitIntakeBilling } = require('./websiteIntake');
const { checkoutSessionParams } = require('./stripe');

const billing = { billingEmail: ' AP@EXAMPLE.INVALID ', billingName: 'Fictional MSP Ltd', billingContactName: 'Director', billingAddress: '1 Test Way\nLondon, UK' };
const profile = parseContactProfile({ ...billing, operationalEmails: ['DIRECTOR@example.invalid', 'engineer@example.invalid', 'director@example.invalid'], commercialEmail: 'director@example.invalid' });

test('same person may use separate login and AP email; recipients are normalized and deduplicated', () => {
  const context = { companyId: 'company-A', email: 'director@example.invalid', profile };
  assert.deepEqual(notificationRecipients(context, 'operational'), ['director@example.invalid', 'engineer@example.invalid']);
  assert.deepEqual(notificationRecipients(context, 'commercial'), ['director@example.invalid']);
  assert.deepEqual(notificationRecipients(context, 'billing'), ['ap@example.invalid']);
  assert.equal(context.email, 'director@example.invalid');
});
test('reject malformed, missing or multi-recipient billing emails', () => {
  for (const value of ['', 'invalid', 'ap@example.invalid,other@example.invalid', 'a@b.invalid\nBcc:x@y.invalid', ['a@b.invalid']]) {
    assert.equal(parseBillingContact({ ...billing, billingEmail: value }), null);
  }
  assert.equal(parseBillingContact({ ...billing, billingAddress: '' }), null);
  assert.equal(parseContactProfile({ ...billing, operationalEmails: ['bad'], commercialEmail: 'director@example.invalid' }), null);
});
test('missing company billing never falls back to the engineer, while standalone legacy records stay compatible', () => {
  assert.deepEqual(notificationRecipients({ companyId: 'a', email: 'engineer@example.invalid', user: { companyAccess: 'member' } }, 'billing'), []);
  assert.deepEqual(notificationRecipients({ companyId: 'a', email: 'engineer@example.invalid', user: { companyAccess: 'member' } }, 'commercial'), []);
  assert.deepEqual(notificationRecipients({ companyId: '', email: 'solo@example.invalid' }, 'billing'), ['solo@example.invalid']);
  assert.deepEqual(notificationRecipients({ companyId: 'a', blocked: true, profile }, 'billing'), []);
});
test('snapshot uses bill-to address, not service location, and stays intact when profile changes', () => {
  const context = { companyId: 'company-A', email: 'engineer@example.invalid', profile };
  const snap = snapshotForInvoice(context, { client: 'Engineer', location: 'Fictional Data Center' });
  assert.equal(snap.billingName, billing.billingName);
  assert.equal(snap.billingAddress, billing.billingAddress);
  assert.equal(snap.billingEmail, 'ap@example.invalid');
  const changed = { ...context, profile: { ...profile, billingAddress: 'New billing address', billingEmail: 'new-ap@example.invalid' } };
  assert.equal(snap.billingAddress, billing.billingAddress);
  assert.deepEqual(notificationRecipients(changed, 'billing'), ['new-ap@example.invalid']);
  assert.equal(invoiceIdentityMatches(snap, changed), true);
  assert.equal(invoiceIdentityMatches(snap, { ...changed, companyId: 'B' }), false);
  assert.equal(snapshotForInvoice({ companyId: '', email: 'solo@example.invalid' }, { location: 'Service site' }).billingAddress, '');
});
test('verified override is job-specific, locks to the original company and cannot fall back after removal', () => {
  const context = { companyId: 'company-A', email: 'engineer@example.invalid', profile };
  const override = { ...billing, billingEmail: 'project-ap@example.invalid', companyId: 'company-A', verified: true };
  const effective = effectiveBillingContext(context, { billingOverride: override });
  const snap = snapshotForInvoice(effective, {});
  assert.equal(snap.source, 'override');
  assert.equal(snap.billingEmail, 'project-ap@example.invalid');
  assert.deepEqual(notificationRecipients(context, 'billing'), ['ap@example.invalid']);
  assert.deepEqual(notificationRecipients(effectiveBillingContext({ ...context, companyId: 'B' }, { billingOverride: override }), 'billing'), []);
  assert.deepEqual(notificationRecipients(effectiveBillingContext(context, { billingSnapshot: snap }), 'billing'), []);
});
test('lookup uses company ID and account identity, not submitted company name or billing alias', async () => {
  const user = { role: 'client', companyId: 'company-A', companyAccess: 'member' };
  const lookedUp = [];
  const db = { collection(name) {
    if (name === 'users') return { where: (field, op, email) => {
      lookedUp.push([field, op, email]);
      return { limit: () => ({ get: async () => ({ docs: [{ data: () => user }] }) }) };
    } };
    return { doc: id => ({ get: async () => ({ exists: id === 'company-A', get: key => key === 'name' ? 'Fictional MSP' : ({ ...profile, verified: true }) }) }) };
  } };
  const record = { clientEmail: ' ENGINEER@example.invalid ', companyName: 'Misleading name', billingEmail: 'attacker@example.invalid' };
  const result = await readContactContext(db, record);
  assert.equal(result.companyId, 'company-A');
  assert.deepEqual(notificationRecipients(result, 'billing'), ['ap@example.invalid']);
  assert.deepEqual(lookedUp[0], ['email', '==', 'engineer@example.invalid']);
  assert.equal((await readContactContext(db, { ...record, companyId: 'company-B' })).blocked, true);
});
test('legacy invoice without a client login can have verified AP delivery without changing its bill-to', () => {
  const context = { companyId: '', email: 'ops@example.invalid' };
  const delivery = { billingContactName: 'Accounts payable', billingEmail: 'ap@example.invalid', companyId: '', clientEmail: context.email, verified: true };
  const record = { billingDeliveryOverride: delivery };
  assert.deepEqual(notificationRecipients(effectiveDeliveryContext(context, record), 'billing'), ['ap@example.invalid']);
  assert.deepEqual(notificationRecipients(effectiveBillingContext(context, record), 'billing'), ['ops@example.invalid']);
  assert.equal(snapshotForInvoice(effectiveBillingContext(context, record), { location: 'Service site' }).billingAddress, '');
  assert.equal(parseDeliveryContact({ ...delivery, billingEmail: 'bad' }), null);
  assert.equal(parseDeliveryContact({ ...delivery, billingContactName: 'AP\nBcc:other' }), null);
  for (const invalid of [{ ...delivery, verified: false }, { ...delivery, clientEmail: 'other@example.invalid' }, { ...delivery, billingEmail: 'bad' }]) {
    assert.deepEqual(notificationRecipients(effectiveDeliveryContext(context, { billingDeliveryOverride: invalid }), 'billing'), []);
  }
  assert.deepEqual(notificationRecipients(effectiveDeliveryContext({ ...context, companyId: 'new-company' }, record), 'billing'), []);
});
test('an issued snapshot is unchanged by delivery-only override and wrong ownership fails closed', () => {
  const context = { companyId: 'company-A', email: 'director@example.invalid', profile };
  const snapshot = snapshotForInvoice(context, {});
  const delivery = { billingContactName: 'New AP', billingEmail: 'new-ap@example.invalid', companyId: context.companyId, verified: true };
  const record = { billingSnapshot: snapshot, billingDeliveryOverride: delivery };
  const effective = effectiveDeliveryContext(context, record);
  assert.deepEqual(notificationRecipients(effective, 'billing'), ['new-ap@example.invalid']);
  assert.equal(snapshot.billingEmail, 'ap@example.invalid');
  assert.equal(snapshot.billingAddress, billing.billingAddress);
  assert.deepEqual(notificationRecipients(effectiveDeliveryContext({ ...context, companyId: 'wrong' }, record), 'billing'), []);
  assert.deepEqual(notificationRecipients(effectiveDeliveryContext(context, { ...record, billingOverride: { verified: false } }), 'billing'), []);
});
test('delivery-only callable requires a verified admin, current revision, issued invoice and safe recipient', async () => {
  const source = readFileSync(require.resolve('./index.js'), 'utf8');
  const block = source.slice(source.indexOf('exports.setInvoiceDeliveryContact ='), source.indexOf('// Historical synthetic records'));
  const job = { clientEmail: 'ops@example.invalid', invoiceSent: true, invoicePdfPath: 'invoices/example.pdf' };
  const stored = { billingSnapshot: { companyId: '', clientEmail: job.clientEmail, billingName: 'Original name' }, paymentReminderStage: 3, serviceFee: 100 };
  const writes = [];
  const db = { collection: name => ({ doc: () => name }), runTransaction: fn => fn({
    get: ref => ref === 'jobs' ? { exists: true, data: () => job } : { get: key => stored[key], data: () => stored },
    set: (ref, fields, options) => { writes.push({ ref, keys: Object.keys(fields), merge: options.merge }); Object.assign(stored, fields); },
    create: (ref, fields) => writes.push({ ref, action: fields.action }),
  }) };
  class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
  const api = {};
  vm.runInNewContext(block, { exports: api, onCall: fn => fn, HttpsError,
    requireVerifiedAdmin: request => { if (request.auth?.token?.role !== 'admin' || request.auth.token.email_verified !== true) throw new HttpsError('permission-denied', 'Denied'); },
    requiredDocumentId: value => value, parseDeliveryContact, getFirestore: () => db,
    readContactContext: async () => ({ companyId: '', email: job.clientEmail }), effectiveBillingContext, invoiceIdentityMatches,
    FieldValue: { serverTimestamp: () => 'test-timestamp' },
  });
  const auth = { token: { role: 'admin', email_verified: true, email: 'admin@example.invalid' } };
  const data = { jobId: 'fictional-job', revision: 0, confirmed: true, deliveryContact: { billingEmail: 'ap@example.invalid', billingContactName: 'AP' } };
  await assert.rejects(api.setInvoiceDeliveryContact({ auth: { token: { role: 'client', email_verified: true } }, data }), { code: 'permission-denied' });
  await assert.rejects(api.setInvoiceDeliveryContact({ auth, data: { ...data, confirmed: false } }), { code: 'invalid-argument' });
  stored.paymentReminderPending = { stage: 3 };
  await assert.rejects(api.setInvoiceDeliveryContact({ auth, data }), { code: 'failed-precondition' });
  delete stored.paymentReminderPending;
  await api.setInvoiceDeliveryContact({ auth, data });
  assert.deepEqual(writes[0].keys, ['billingDeliveryOverride', 'billingDeliveryRevision']);
  assert.equal(writes[0].merge, true);
  assert.equal(writes[1].action, 'invoiceDeliveryContactChanged');
  assert.equal(stored.billingSnapshot.billingName, 'Original name');
  assert.equal(stored.paymentReminderStage, 3);
  assert.equal(stored.serviceFee, 100);
  await assert.rejects(api.setInvoiceDeliveryContact({ auth, data }), { code: 'aborted' });
  assert.equal(writes.length, 2);
});
test('public intake keeps optional billing suggestion private and leaves cached v2 fingerprints stable', () => {
  const base = { fullName: 'Engineer', email: 'engineer@example.invalid', phone: '4085550100', serviceType: 'Repair' };
  const payload = { ...base, billingEmail: ' AP@EXAMPLE.INVALID ', billingAddress: 'Billing address', billingCompany: 'MSP' };
  assert.equal(validateWebsiteIntake(payload), '');
  const { operational, suggestion } = splitIntakeBilling(canonicalIntake(payload));
  assert.equal(operational.email, base.email);
  assert.equal(operational.billingEmail, undefined);
  assert.equal(suggestion.billingEmail, 'ap@example.invalid');
  assert.equal(suggestion.billingAddress, 'Billing address');
  assert.deepEqual(canonicalIntake({ ...base, billingEmail: '', billingAddress: '' }), canonicalIntake(base));
  assert.equal(splitIntakeBilling(canonicalIntake(base)).suggestion, null);
  assert.notEqual(validateWebsiteIntake({ ...base, billingEmail: 'invalid' }), '');
});
test('Stripe checkout uses billing mailbox but preserves authenticated payer, invoice ID and amount', () => {
  const payer = { email: 'director@example.invalid', uid: 'uid-A' };
  const original = checkoutSessionParams({ jobId: 'job-A', job: {}, amountCents: 165000, payer });
  const split = checkoutSessionParams({ jobId: 'job-A', job: {}, amountCents: 165000, payer, billingEmail: 'ap@example.invalid' });
  assert.equal(split.customer_email, 'ap@example.invalid');
  assert.deepEqual({ ...split, customer_email: payer.email }, original);
  assert.equal(split.metadata.paidBy, payer.email);
  assert.equal(split.metadata.paidByUid, payer.uid);
  assert.equal(split.client_reference_id, 'job-A');
});
