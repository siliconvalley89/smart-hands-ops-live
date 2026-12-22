const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { summarizeOperations, summarizeFinance, summarizeDeliveries, summarizePipeline, loadManagementOverview } = require('./managementOverview');
const DAY = 86400000;
const HOUR = 3600000;
const now = Date.UTC(2026, 11, 22, 20);
const timestamp = ms => ({ toMillis: () => ms });
const pending = { status: 'Pending', createdAt: timestamp(now - 6 * HOUR) };
const paused = { ...pending, responseTimer: { pausedAtMs: now - HOUR, totalPausedMs: 0, reason: 'awaitingClient' } };
const assigned = { status: 'Assigned', assignedTechEmail: 'tech@example.invalid', assignedTechName: 'Demo Tech', scheduledFor: timestamp(now + DAY) };
const moneyRow = (job = {}, billing = { serviceFee: 100, consumablePrices: { item: 15 } }, items = [{ id: 'item', qty: 2 }], payments = []) =>
  ({ job: { invoiceSent: true, adminSignedOffAt: timestamp(now - 40 * DAY), ...job }, billing, items, payments });
const metrics = {
  website: { received: 3, approved: 2, booked: 1, completed: 1, pending: 1, declined: 0, missingJob: 0, excluded: 7 },
  quote: { sent: 2, accepted: 1, open: 1, expired: 0, withdrawn: 0, missingJob: 0, excluded: 2 },
};
const mockPipeline = { metrics, drafts: [
  { recipient: 'demo1@example.invalid', body: 'secret correspondence', approved: false },
  { recipient: 'demo2@example.invalid', approved: true },
  { recipient: '', approved: false },
] };

test('operations exclude QA and scheduled timers, hold is separate from active overdue; workload does not leak email', () => {
  const result = summarizeOperations([
    pending, paused, assigned,
    { ...pending, scheduledFor: timestamp(now + DAY) },
    { ...pending, createdAt: timestamp(now - HOUR) },
    { ...pending, responseTimer: { pausedAtMs: null, totalPausedMs: 3 * HOUR, revision: 2 } },
    { ...pending, createdAt: null },
    { ...pending, isTestData: true },
    { ...assigned, status: 'Completed' },
    { ...assigned, scheduledFor: timestamp(now + 7 * DAY) },
    { ...assigned, status: 'On Site', scheduledFor: timestamp(now - HOUR) },
  ], now);
  assert.equal(result.open, 9);
  assert.equal(result.pendingUnassigned, 6);
  assert.equal(result.held, 1);
  assert.equal(result.heldOverdue, 1);
  assert.equal(result.holds.awaitingClient, 1);
  assert.equal(result.overdue, 1);
  assert.equal(result.unknownTimer, 1);
  assert.equal(result.upcoming, 2);
  assert.equal(result.upcomingUnassigned, 1);
  assert.equal(result.assigned, 2);
  assert.equal(result.dispatched, 1);
  assert.deepEqual(result.workload, [{ name: 'Demo Tech', open: 3, upcoming: 1 }]);
  assert.doesNotMatch(JSON.stringify(result), /@example/);
});

test('sent invoice ledger subtracts nonvoided receipts per invoice and excludes QA and unsent jobs', () => {
  const result = summarizeFinance([
    moneyRow({}, undefined, undefined, [{ amount: 25 }, { amount: 100, voided: true }]),
    moneyRow({ adminSignedOffAt: timestamp(now - 30 * DAY - HOUR) }, { serviceFee: 50 }, [], [{ amount: 100 }]),
    moneyRow({ adminSignedOffAt: null }, { serviceFee: 30 }, [], []),
    moneyRow({ isTestData: true }, { serviceFee: 9999 }),
    moneyRow({ invoiceSent: false }, { serviceFee: 9999 }),
    moneyRow({ adminSignedOffAt: timestamp(now - 30 * DAY - HOUR) }, { serviceFee: 20 }, [], []),
  ], now);
  assert.deepEqual(result, { state: 'ready', invoices: 4, billedCents: 23000, paidCents: 12500, outstandingCents: 15500,
    openCount: 3, overdueCents: 10500, overdueCount: 1, unknownDueCount: 1 });
});

test('finance refuses unknown amounts and missing billing rather than showing zero', () => {
  for (const row of [moneyRow({}, null), moneyRow({}, { serviceFee: 'invalid' }), moneyRow({}, undefined, undefined, [{ amount: -1 }])]) {
    const result = summarizeFinance([row], now);
    assert.equal(result.state, 'unavailable');
    assert.equal('outstandingCents' in result, false);
  }
  assert.equal(summarizeFinance([], now).outstandingCents, 0);
});

test('delivery issue requests are deduplicated by ID; customer and management counted separately', () => {
  const both = { id: 'one', delivery: { customer: { state: 'failed' }, management: { state: 'unknown' } } };
  const result = summarizeDeliveries([both, both,
    { id: 'two', delivery: { management: { state: 'failed' } } },
    { ...both, id: 'qa', isTestData: true },
    { id: 'reviewed', delivery: { customer: { state: 'reviewed' } } }]);
  assert.deepEqual(result, { state: 'ready', requests: 2, customer: 1, management: 2 });
});

test('pipeline copies only approved aggregate fields and refuses truncated values', () => {
  const result = summarizePipeline(mockPipeline);
  assert.deepEqual(result.followups, { due: 3, awaitingApproval: 1, approved: 1, held: 1 });
  assert.deepEqual(result.website, metrics.website);
  assert.deepEqual(result.quote, metrics.quote);
  assert.doesNotMatch(JSON.stringify(result), /example.invalid|secret correspondence|recipient/);
  assert.equal(summarizePipeline({ truncated: true }).state, 'unavailable');
  assert.equal(summarizePipeline({ metrics: {}, drafts: [] }).state, 'unavailable');
});

function mockDb({ capActive = false, capInvoices = false, capDetail = false, failDelivery = false } = {}) {
  const history = [];
  const snap = rows => ({ size: rows.length, docs: rows.map((row, i) => ({ id: row.id || 'd' + i, data: () => row })) });
  function query(name, filter) {
    return {
      where: (field, op, val) => query(name, [field, op, val]),
      limit: n => ({ get: async () => {
        history.push({ name, filter, limit: n });
        if (name === 'websiteIntakes' && failDelivery) throw Error('private error');
        if (name === 'jobs' && filter[0] === 'status') return snap(capActive ? Array.from({ length: n }, () => pending) : [pending, paused]);
        if (name === 'jobs' && filter[0] === 'invoiceSent') return snap(capInvoices ? Array.from({ length: n }, () => ({ invoiceSent: true })) : [{ id: 'invoice', invoiceSent: true, adminSignedOffAt: timestamp(now - 40 * DAY) }, { id: 'qa', invoiceSent: true, isTestData: true }]);
        if (name === 'jobs/invoice/consumables') return snap(capDetail ? Array.from({ length: n }, () => ({ qty: 1 })) : []);
        if (name === 'jobs/invoice/payments') return snap([{ amount: 5 }]);
        if (name === 'websiteIntakes') return snap([]);
        throw Error('Unexpected query');
      } }),
      doc: id => ({
        get: async () => {
          history.push({ name, id });
          assert.equal(name, 'jobBilling');
          assert.equal(id, 'invoice', 'QA billing never read');
          return { exists: true, data: () => ({ serviceFee: 100 }) };
        },
        collection: child => query(name + '/' + id + '/' + child),
      }),
    };
  }
  // No write methods are implemented: any attempt to mutate fails.
  return { collection: name => query(name), history };
}
test('snapshot uses bounded reads, no writes, one pipeline load, no PII or partial figures', async () => {
  const db = mockDb({ failDelivery: true });
  let called = 0;
  const result = await loadManagementOverview(db, async (passedDb, days, asOf) => {
    assert.equal(passedDb, db); assert.equal(days, 30); assert.equal(asOf, now); called++;
    return mockPipeline;
  }, now);
  assert.equal(called, 1);
  assert.equal(result.asOf, now);
  assert.equal(result.operations.held, 1);
  assert.equal(result.finance.outstandingCents, 9500);
  assert.equal(result.deliveries.state, 'unavailable');
  assert.equal('requests' in result.deliveries, false);
  assert.doesNotMatch(JSON.stringify(result), /private error|secret correspondence|example.invalid/);
  assert.ok(db.history.every(read => read.name === 'jobBilling' || read.limit > 0 && read.limit <= 501));
});

test('source limits fail closed and unrelated panels still load', async () => {
  const result = await loadManagementOverview(mockDb({ capActive: true, capInvoices: true }), async () => mockPipeline, now);
  assert.equal(result.operations.state, 'unavailable');
  assert.equal(result.finance.state, 'unavailable');
  assert.equal(result.pipeline.state, 'ready');
  assert.equal(result.deliveries.requests, 0);
  const details = await loadManagementOverview(mockDb({ capDetail: true }), async () => ({ truncated: true }), now);
  assert.equal(details.finance.state, 'unavailable');
  assert.equal(details.pipeline.state, 'unavailable');
  assert.equal(details.operations.state, 'ready');
});

test('overview callable authorizes a verified admin before loading even one record', async () => {
  const source = readFileSync(require.resolve('./index.js'), 'utf8');
  const admin = source.slice(source.indexOf('function requireVerifiedAdmin('), source.indexOf('function requiredDocumentId('));
  const endpoint = source.slice(source.indexOf('exports.getManagementOverview ='), source.indexOf('exports.getLeadPipeline ='));
  class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
  let calls = 0;
  const db = {};
  const context = { exports: {}, HttpsError, onCall: fn => fn, getFirestore: () => { calls++; return db; }, loadPipeline: () => {},
    loadManagementOverview: async received => { assert.equal(received, db); return { state: 'read-only' }; } };
  vm.runInNewContext(admin + endpoint, context);
  const invoke = context.exports.getManagementOverview;
  for (const token of [null, { role: 'admin', email_verified: false }, { role: 'adminAssistant', email_verified: true }, { role: 'client', email_verified: true }, { role: 'tech', email_verified: true }, { role: 'seniorConsultant', email_verified: true }]) {
    await assert.rejects(invoke({ auth: token && { token }, data: {} }), error => error.code === 'permission-denied');
  }
  assert.equal(calls, 0);
  assert.deepEqual(await invoke({ auth: { token: { role: 'admin', email_verified: true } }, data: { uid: 'other', days: 999 } }), { state: 'read-only' });
  assert.equal(calls, 1);
});

test('finance uses explicit invoice due dates, not earlier signoffs, and still ages legacy invoices', () => {
  const result = summarizeFinance([
    moneyRow({ adminSignedOffAt: timestamp(now - 60 * DAY), invoiceIssuedAt: timestamp(now - DAY), invoiceDueAt: timestamp(now + 29 * DAY) }, { serviceFee: 100 }, [], []),
    moneyRow({ adminSignedOffAt: timestamp(now - 40 * DAY) }, { serviceFee: 50 }, [], []),
  ], now);
  assert.equal(result.overdueCount, 1);
  assert.equal(result.overdueCents, 5000);
});
