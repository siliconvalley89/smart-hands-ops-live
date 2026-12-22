// Run with node --test functions/payment-reminders.test.cjs. No SDK or network.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { reminderStageFor } = require('./reminders');
const { invoiceDueMillis, hasIssueTerms } = require('./invoiceTerms');
const { notificationRecipients, invoiceIdentityMatches, effectiveDeliveryContext } = require('./companyContacts');
const source = readFileSync(require.resolve('./index.js'), 'utf8');
const block = source.slice(source.indexOf('const DAY_MS ='), source.indexOf('// Emails a link to the job'));
const now = Date.parse('2026-12-16T09:15:00-08:00');
const day = 86400000;

function fixture(days, options = {}) {
  const billing = { serviceFee: 450, ...options.billing };
  const job = {
    invoiceSent: true, clientEmail: 'client@example.invalid',
    adminSignedOffAt: { toMillis: () => now - (30 + days) * day },
    ...options.job,
  };
  const sent = [];
  const docs = (rows = []) => ({ docs: rows.map(row => ({ id: 'x', data: () => row })) });
  const jobRef = { id: 'synthetic', collection: name => name };
  const billingRef = { set(fields) {
    if (options.writeError) throw Error('write');
    Object.assign(billing, fields);
  } };
  const tx = {
    get(ref) {
      if (ref === jobRef) return { data: () => job };
      if (ref === billingRef) return { data: () => ({ ...billing }) };
      return docs(options[ref]);
    },
    set(ref, fields) { assert.equal(ref, billingRef); Object.assign(billing, fields); },
  };
  let queue = Promise.resolve();
  const db = {
    runTransaction(fn) { return queue = queue.then(() => fn(tx)); },
    collection(name) {
      return {
        doc: () => name === 'jobs' ? jobRef : billingRef,
        where() { return this; }, orderBy() { return this; }, limit() { return this; },
        get: () => name === 'users' ? docs([{ email: 'admin@example.invalid' }]) :
          { size: 1, docs: [{ id: jobRef.id, ref: jobRef, data: () => job }] },
      };
    },
  };
  const secret = { value: () => 'fake' };
  const api = {};
  vm.runInNewContext(block, {
    exports: api, reminderStageFor, invoiceDueMillis, hasIssueTerms, getFirestore: () => db, onSchedule: (_, fn) => fn,
    notificationRecipients, invoiceIdentityMatches, effectiveDeliveryContext,
    isLive: () => true,
    configuredOperationalTemplates: async () => ({ billing: 'billing-template' }),
    readContactContext: async (_db, record) => ({ email: record.clientEmail?.trim(), companyId: record.companyId || '', profile: options.profile }),
    Date: class extends Date { static now() { return now; } },
    Timestamp: { fromMillis: n => n }, console: { error() {} },
    emailjsServiceId: secret, emailjsTemplateId: secret, emailjsPublicKey: secret, emailjsPrivateKey: secret,
    sendEmailJs: async (...args) => {
      const message = args.at(-1);
      sent.push(message);
      if (options.sendError && message.job_status === 'Payment reminder') throw Error('unknown delivery');
    },
  });
  return { run: api.sendPaymentReminders, billing, sent,
    clients: () => sent.filter(m => m.job_status === 'Payment reminder') };
}

for (const [age, stage] of [[-1,0],[0,0],[1,1],[6,1],[7,2],[11,2],[13,2],[14,3],[24,3],[27,3]]) {
  test('elapsed days ' + age, async () => {
    const fee = age === 24 ? 650 : 450;
    const f = fixture(age, { billing: { serviceFee: fee } });
    await f.run();
    if (!stage) return assert.equal(f.sent.length, 0);
    assert.equal(f.billing.paymentReminderStage, stage);
    assert.equal(f.sent.length, 2);
    const [client, digest] = f.sent.map(m => m.status_message);
    assert.ok(client.includes(age + (age === 1 ? ' day' : ' days') + ' past due'));
    assert.ok(client.includes('$' + fee + '.00'));
    assert.equal(client.startsWith('Final reminder:'), stage === 3);
    assert.ok(digest.includes('$' + fee + '.00, ' + age + ' day(s) overdue'));
  });
}
for (const age of [1 / day, 0.5, 0.999, (day - 1) / day]) {
  test('digest only during first overdue day at ' + age + ' days', async () => {
    const f = fixture(age);
    await f.run();
    assert.deepEqual(f.sent.map(m => m.job_status), ['Receivables digest']);
    assert.ok(f.sent[0].status_message.includes('$450.00, 0 day(s) overdue'));
    assert.equal(f.billing.paymentReminderPending, undefined);
    assert.equal(f.billing.paymentReminderStage, undefined);
  });
}
test('paid invoice stays out of first-day digest', async () => {
  const f = fixture(0.5, { payments: [{ amount: 450 }] });
  await f.run();
  assert.equal(f.sent.length, 0);
});
for (const options of [
  { job: { invoiceSent: false } }, { job: { adminSignedOffAt: null } },
  { payments: [{ amount: 450 }] }, { payments: [{ amount: 451 }] },
  { payments: [{ amount: 'invalid' }] },
]) test('skip ' + JSON.stringify(options), async () => {
  const f = fixture(27, options);
  await f.run();
  assert.equal(f.sent.length, 0);
});
test('partial payment, consumables, voids and missed stages', async () => {
  const f = fixture(24, { billing: { paymentReminderStage: 1, consumablePrices: { x: 1.25 } },
    consumables: [{ qty: 2 }], payments: [{ amount: 450, voided: true }, { amount: 100.01 }] });
  await f.run();
  assert.ok(f.clients()[0].status_message.includes('$352.49'));
  assert.equal(f.billing.paymentReminderStage, 3);
});
for (const options of [{ job: { clientEmail: ' ' } }, { billing: { paymentReminderStage: 3 } }]) {
  test('digest only ' + JSON.stringify(options), async () => {
    const f = fixture(27, options);
    await f.run();
    assert.deepEqual(f.sent.map(m => m.job_status), ['Receivables digest']);
  });
}
for (const options of [{}, { sendError: true }, { writeError: true }]) {
  test('overlap and retry ' + JSON.stringify(options), async () => {
    const f = fixture(27, options);
    await Promise.all([f.run(), f.run()]);
    await f.run();
    assert.equal(f.clients().length, 1);
    if (options.sendError || options.writeError) {
      assert.equal(f.billing.paymentReminderStage, undefined);
      assert.equal(f.billing.paymentReminderPending.stage, 3);
    } else assert.equal(f.billing.paymentReminderPending, null);
  });
}

const splitProfile = {
  operationalEmails: ['ops@example.invalid', 'engineer@example.invalid'],
  commercialEmail: 'director@example.invalid',
  billingEmail: 'ap@example.invalid', billingContactName: 'Accounts',
};
test('company reminder reaches verified billing mailbox, never operational recipient', async () => {
  const f = fixture(24, { job: { companyId: 'fictional', clientEmail: 'engineer@example.invalid' }, profile: splitProfile });
  await f.run();
  assert.equal(f.clients()[0].to_email, 'ap@example.invalid');
  assert.equal(f.clients()[0].to_name, 'Accounts');
});
test('unconfigured company remains in admin digest with billing hold', async () => {
  const f = fixture(24, { job: { companyId: 'fictional' } });
  await f.run();
  assert.equal(f.clients().length, 0);
  assert.ok(f.sent[0].status_message.includes('billing contact needs review'));
  assert.equal(f.billing.paymentReminderPending, undefined);
});
test('explicitly marked test invoice never sends a reminder or affects digest', async () => {
  const f = fixture(24, { job: { isTestData: true } });
  await f.run();
  assert.equal(f.sent.length, 0);
});
test('company mismatch on prior invoice snapshot blocks reminder', async () => {
  const f = fixture(24, { job: { companyId: 'other' }, billing: { billingSnapshot: { companyId: 'original' } }, profile: splitProfile });
  await f.run();
  assert.equal(f.clients().length, 0);
  assert.ok(f.sent[0].status_message.includes('billing contact needs review'));
});
test('legacy issued invoice routes only to verified delivery address and preserves reminder history', async () => {
  const delivery = { companyId: '', clientEmail: 'client@example.invalid', billingContactName: 'Accounts payable', billingEmail: 'ap@example.invalid', verified: true };
  const f = fixture(24, { billing: { billingDeliveryOverride: delivery, paymentReminderStage: 1 } });
  await f.run();
  assert.equal(f.clients().length, 1);
  assert.equal(f.clients()[0].to_email, delivery.billingEmail);
  assert.equal(f.billing.paymentReminderStage, 3);
  assert.equal(f.billing.billingSnapshot, undefined);
  const alreadySent = fixture(27, { billing: { billingDeliveryOverride: delivery, paymentReminderStage: 3 } });
  await alreadySent.run();
  assert.equal(alreadySent.clients().length, 0);
});
test('legacy delivery override fails closed if the record is reassociated', async () => {
  const f = fixture(24, { job: { companyId: 'new-company' }, profile: splitProfile, billing: { billingDeliveryOverride: { companyId: '', clientEmail: 'client@example.invalid', billingContactName: 'AP', billingEmail: 'ap@example.invalid', verified: true } } });
  await f.run();
  assert.equal(f.clients().length, 0);
  assert.ok(f.sent[0].status_message.includes('billing contact needs review'));
});

test('explicit issued date overrides earlier work signoff without duplicate or early reminders', async () => {
  const f = fixture(27, { job: { invoiceIssuedAt: new Date(now - day), invoiceDueAt: new Date(now + 29 * day) } });
  await f.run();
  assert.equal(f.sent.length, 0);
  const due = fixture(27, { job: { invoiceIssuedAt: new Date(now - 31 * day), invoiceDueAt: new Date(now - day) } });
  await due.run();
  assert.equal(due.clients().length, 1);
  assert.equal(due.sent.filter(item => item.job_status === 'Receivables digest').length, 1);
  assert.match(due.clients()[0].status_message, /1 day past due/);
});
