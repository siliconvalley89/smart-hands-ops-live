// Synthetic tests only. No Firebase project, no credentials and no outbound traffic.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseContactProfile, parseBillingContact, readContactContext, notificationRecipients, invoiceIdentityMatches, effectiveBillingContext, snapshotForInvoice } = require('./companyContacts');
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
