const test = require('node:test');
const assert = require('node:assert/strict');
const {
  initialDelivery, claimIntakeDelivery, completeDelivery, deliveryDueAt,
  websiteDeliveryOutcome, reviewIntakeDelivery, websiteDeliveryRecipient,
} = require('./websiteIntake');
const { createOutbound } = require('./outbound');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const now = Date.UTC(2026, 11, 22, 18);
const customer = 'demo-contact@example.invalid';
const manager = 'info@siliconvalleysmarthands.com';
const sent = { state: 'sent', attempts: 1, dueAt: null, revision: 2 };
const failed = { state: 'failed', attempts: 3, failureReason: 'rateLimit', dueAt: null, revision: 6 };
const row = (state = failed, extras = {}) => ({
  status: 'Pending review', email: customer, delivery: { customer: state, management: sent }, ...extras,
});
const request = (extras = {}) => ({ channel: 'customer', action: 'retry', revision: 6, recipient: customer, ...extras });
const review = (intake, extras = {}) => reviewIntakeDelivery(intake, request(extras), now);

test('three confirmed rate limits exhaust automatic attempts; one reviewed retry is bounded', () => {
  let state = initialDelivery(now).customer;
  for (let n = 1; n <= 3; n++) {
    const startedAt = state.dueAt;
    const claim = claimIntakeDelivery(row(state), 'customer', startedAt, 'token-' + n);
    assert.equal(claim.attempts, n);
    assert.equal(claimIntakeDelivery(row(claim), 'customer', startedAt, 'duplicate'), null);
    state = completeDelivery(claim, claim.token, 'rateLimit', startedAt + 1);
    assert.equal(state.state, n < 3 ? 'retry' : 'failed');
  }
  assert.equal(state.failureReason, 'rateLimit');
  const queued = review(row(state));
  assert.equal(queued.state, 'retry');
  assert.equal(queued.manualRetryCount, 1);
  assert.equal(queued.attempts, 3);
  assert.equal(deliveryDueAt(row(queued).delivery), now);
  assert.equal(review(row(queued)), null, 'a duplicate admin action cannot requeue');
  const claim = claimIntakeDelivery(row(queued), 'customer', now, 'retry');
  assert.equal(claim.attempts, 4);
  assert.equal(claimIntakeDelivery(row(claim), 'customer', now, 'racing'), null);
  assert.equal(completeDelivery(claim, 'wrong', 'sent', now), null);
  const fourth = completeDelivery(claim, 'retry', 'rateLimit', now + 1);
  assert.equal(fourth.state, 'failed');
  assert.equal(fourth.dueAt, null);
  assert.equal(review(row(fourth), { revision: fourth.revision }), null);
  assert.deepEqual(row(fourth).delivery.management, sent);
});

test('no recovery for uncertain, legacy, successful, stale, test, resolved or changed recipient records', () => {
  for (const state of [
    { ...failed, state: 'unknown' }, { ...failed, failureReason: 'failed' },
    { ...failed, failureReason: undefined }, { ...failed, manualRetryCount: 1 },
    { ...failed, attempts: 2 }, { ...failed, state: 'sending' },
    sent, { ...failed, state: 'reviewed' }, null,
  ]) assert.equal(review(row(state)), null);
  assert.equal(review(row(failed, { isTestData: true })), null);
  assert.equal(review(row(failed, { status: 'Approved' })), null);
  assert.equal(review(row(failed, { status: 'Declined' })), null);
  assert.equal(review(row(failed, { email: 'different@example.invalid' })), null);
  assert.equal(review(row(failed), { recipient: 'billing@example.invalid' }), null);
  assert.equal(review(row(failed), { channel: 'billing' }), null);
  assert.equal(review(row(failed), { revision: 5 }), null);
  assert.equal(review(row(failed), { channel: 'management', recipient: manager }), null);
});

test('a queued recovery is stopped if the record or recipient changes before claim', () => {
  const queued = review(row());
  for (const adjusted of [{ status: 'Approved' }, { status: 'Declined' }, { email: 'changed@example.invalid' }]) {
    const claim = claimIntakeDelivery(row(queued, adjusted), 'customer', now, 'token');
    assert.equal(claim.state, 'failed');
    assert.equal(claim.failureReason, 'recoveryBlocked');
    assert.equal(claim.dueAt, null);
  }
  assert.equal(claimIntakeDelivery(row(queued, { isTestData: true }), 'customer', now, 'token'), null);
  assert.equal(websiteDeliveryRecipient(row(failed, { billingEmail: 'ap@example.invalid' }), 'customer'), customer);
  assert.equal(websiteDeliveryRecipient(row(), 'management'), manager);
});

test('lease expiry is uncertain; resolving it records review without pretending sent', () => {
  const claim = claimIntakeDelivery(row(initialDelivery(now).customer), 'customer', now, 'lease');
  const expired = claimIntakeDelivery(row(claim), 'customer', claim.dueAt, 'another');
  assert.equal(expired.state, 'unknown');
  assert.equal(expired.failureReason, 'leaseExpired');
  assert.equal(completeDelivery(expired, 'lease', 'sent', now), null);
  const closed = review(row(expired), { action: 'close', revision: expired.revision });
  assert.equal(closed.state, 'reviewed');
  assert.equal(closed.reviewedFrom, 'unknown');
  assert.equal(closed.dueAt, null);
  assert.equal(review(row(closed), { action: 'close', revision: closed.revision }), null);
  assert.equal(review(row(expired, { isTestData: true }), { action: 'close', revision: expired.revision }), null);
});

test('provider timeout and server errors are never treated as known rejection', () => {
  for (const message of ['EmailJS 408: timeout', 'EmailJS 500: server error', 'EmailJS 503: unavailable', 'fetch failed', 'aborted']) {
    assert.equal(websiteDeliveryOutcome(new Error(message)), 'unknown');
  }
  assert.equal(websiteDeliveryOutcome(new Error('EmailJS 429: limited')), 'rateLimit');
  assert.equal(websiteDeliveryOutcome(new Error('EmailJS 400: invalid template')), 'failed');
  const claim = claimIntakeDelivery(row(initialDelivery(now).customer), 'customer', now, 't');
  for (const outcome of ['unknown', 'failed']) {
    const complete = completeDelivery(claim, 't', outcome, now);
    assert.equal(complete.dueAt, null);
    assert.equal(review(row(complete), { revision: complete.revision }), null);
  }
});

test('demo simulation writes only the selected fictional recipient and cannot reach live action', async () => {
  const log = [];
  const outbound = createOutbound({ isLive: () => false, recordSimulation: async record => log.push(record), logger: { log() {}, error() {} } });
  const queued = review(row());
  const claim = claimIntakeDelivery(row(queued), 'customer', now, 'single');
  await outbound.simulate('email', { summary: 'Website intake recovery (simulated)', recipientEmails: [websiteDeliveryRecipient(row(), 'customer')] });
  const simulated = completeDelivery(claim, 'single', 'simulated', now + 1);
  assert.equal(simulated.state, 'simulated');
  assert.equal(simulated.dueAt, null);
  assert.deepEqual(log.map(entry => entry.recipientEmails), [[customer]]);
  assert.equal(claimIntakeDelivery(row(simulated), 'customer', now + 1, 'repeat'), null);
  const production = createOutbound({ isLive: () => true, recordSimulation: async () => assert.fail('simulation wrote to production') });
  await assert.rejects(production.simulate('email', {}), /Refusing/);
});


test('callable refuses unauthorized roles and performs only one audited transaction', async () => {
  const source = readFileSync(require.resolve('./index.js'), 'utf8');
  const requireAdmin = source.slice(source.indexOf('function requireVerifiedAdmin('), source.indexOf('exports.setCompanyContacts'));
  const endpoint = source.slice(source.indexOf('exports.reviewWebsiteIntakeDelivery ='), source.indexOf('exports.notifyWebsiteIntake ='));
  let intake = row();
  const audits = [];
  const ref = { id: 'fictional' };
  const db = {
    collection: name => ({ doc: () => name === 'websiteIntakes' ? ref : { id: 'audit' } }),
    runTransaction: async fn => fn({
      get: async () => ({ exists: true, data: () => intake }),
      update: (r, fields) => { assert.equal(r, ref); intake = { ...intake, ...fields }; },
      create: (r, entry) => { audits.push(entry); },
    }),
  };
  class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
  const context = {
    exports: {}, require, Date, Number, HttpsError, onCall: fn => fn,
    isLive: () => true, isDemo: () => false, getFirestore: () => db,
    DELIVERY_CHANNELS: ['customer', 'management'], reviewIntakeDelivery, deliveryDueAt,
    FieldValue: { serverTimestamp: () => 'server-time' },
    processWebsiteIntakeDelivery: () => assert.fail('production callable must not send'),
  };
  vm.runInNewContext(requireAdmin + endpoint, context);
  const invoke = context.exports.reviewWebsiteIntakeDelivery;
  const data = { ...request(), intakeId: 'fictional', confirmed: true };
  for (const token of [null, { role: 'admin', email_verified: false }, { role: 'adminAssistant', email_verified: true }, { role: 'client', email_verified: true }, { role: 'tech', email_verified: true }]) {
    await assert.rejects(invoke({ auth: token && { token }, data }), err => err.code === 'permission-denied');
  }
  const auth = { token: { role: 'admin', email_verified: true, email: 'admin@example.invalid' } };
  await assert.rejects(invoke({ auth, data: { ...data, confirmed: false } }), err => err.code === 'invalid-argument');
  await assert.rejects(invoke({ auth, data: { ...data, recipient: 'wrong@example.invalid' } }), err => err.code === 'failed-precondition');
  assert.equal(audits.length, 0);
  await invoke({ auth, data });
  assert.equal(intake.delivery.customer.state, 'retry');
  assert.equal(intake.delivery.management.state, 'sent');
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, 'notificationRetryQueued');
  await assert.rejects(invoke({ auth, data }), err => err.code === 'failed-precondition');
  assert.equal(audits.length, 1);
});
