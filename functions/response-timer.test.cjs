const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { RESPONSE_TIMER_REASONS, transitionResponseTimer } = require('./responseTimer');
const hour = 3600000;
const created = Date.UTC(2026, 11, 22, 8);
const job = (overrides = {}) => ({ status: 'Pending', createdAt: new Date(created), scheduledFor: null, ...overrides });
const pause = (row, now, revision = 0, reason = 'scopePricing') => transitionResponseTimer(row, { action: 'pause', reason, revision }, now);
const resume = (row, now, revision) => transitionResponseTimer(row, { action: 'resume', revision }, now);

test('pause and resume accumulate only real server-measured held time', () => {
  const first = pause(job(), created + hour);
  assert.deepEqual(first, { pausedAtMs: created + hour, totalPausedMs: 0, revision: 1, reason: 'scopePricing' });
  const resumed = resume(job({ responseTimer: first }), created + 6 * hour, 1);
  assert.equal(resumed.pausedAtMs, null);
  assert.equal(resumed.totalPausedMs, 5 * hour);
  assert.equal(resumed.revision, 2);
  const second = pause(job({ responseTimer: resumed }), created + 7 * hour, 2, 'awaitingClient');
  const secondResume = resume(job({ responseTimer: second }), created + 10 * hour, 3);
  assert.equal(secondResume.totalPausedMs, 8 * hour);
  assert.equal(secondResume.revision, 4);
});

test('pause after breach leaves original timestamp and elapsed active time intact', () => {
  const row = job();
  const hold = pause(row, created + 6 * hour);
  assert.equal(hold.pausedAtMs - created - hold.totalPausedMs, 6 * hour);
  const resumed = resume(job({ responseTimer: hold }), created + 20 * hour, 1);
  assert.equal(created + 20 * hour - created - resumed.totalPausedMs, 6 * hour);
  assert.equal(row.createdAt.getTime(), created);
  assert.equal(row.status, 'Pending');
});

test('invalid states, stale revisions, duplicate actions, synthetic, scheduled and active jobs fail closed', () => {
  for (const extra of [{ status: 'Assigned' }, { status: 'Completed' }, { scheduledFor: new Date(created + hour) },
    { invoiceSent: true }, { isTestData: true }, { createdAt: null }, { createdAt: new Date(created + 2 * hour) },
    { responseTimer: { revision: 0, pausedAtMs: null, totalPausedMs: -1 } }]) assert.equal(pause(job(extra), created + hour), null);
  assert.equal(pause(job(), created + hour, 1), null);
  assert.equal(pause(job(), created + hour, 0, 'arbitrary private note'), null);
  assert.equal(resume(job(), created + hour, 0), null);
  const held = pause(job(), created + hour);
  assert.equal(pause(job({ responseTimer: held }), created + 2 * hour, 1), null);
  assert.equal(resume(job({ responseTimer: held }), created + hour - 1, 1), null);
  assert.equal(resume(job({ responseTimer: held }), created + 2 * hour, 0), null);
});

test('callable permits only verified admin, writes only timer and audited event, rejects stale client', async () => {
  const source = readFileSync(require.resolve('./index.js'), 'utf8');
  const endpoint = source.slice(source.indexOf('function requireVerifiedAdmin('), source.indexOf('exports.setCompanyContacts ='));
  let row = job({ clientEmail: 'fictional@example.invalid' });
  const audits = [];
  const ref = { id: 'job' };
  const db = {
    collection: name => ({ doc: () => name === 'jobs' ? ref : { id: 'audit' } }),
    runTransaction: async fn => fn({
      get: async () => ({ exists: true, data: () => row }),
      update: (updated, fields) => { assert.equal(updated, ref); assert.deepEqual(Object.keys(fields), ['responseTimer']); row = { ...row, ...fields }; },
      create: (_, audit) => audits.push(audit),
    }),
  };
  class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
  const context = { exports: {}, onCall: fn => fn, getFirestore: () => db,
    FieldValue: { serverTimestamp: () => 'server-time' }, Date: { now: () => created + hour },
    HttpsError, Number, RESPONSE_TIMER_REASONS, transitionResponseTimer };
  vm.runInNewContext(endpoint, context);
  const invoke = context.exports.setResponseTimer;
  const data = { jobId: 'job', action: 'pause', reason: 'awaitingClient', revision: 0 };
  for (const token of [null, { role: 'admin', email_verified: false }, { role: 'adminAssistant', email_verified: true },
    { role: 'tech', email_verified: true }, { role: 'client', email_verified: true }]) {
    await assert.rejects(invoke({ auth: token && { token }, data }), err => err.code === 'permission-denied');
  }
  const auth = { token: { role: 'admin', email_verified: true, email: 'admin@example.invalid' } };
  await invoke({ auth, data });
  assert.equal(row.status, 'Pending');
  assert.equal(row.scheduledFor, null);
  assert.equal(row.clientEmail, 'fictional@example.invalid');
  assert.equal(row.createdAt.getTime(), created);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, 'responseTimerPaused');
  await assert.rejects(invoke({ auth, data }), err => err.code === 'failed-precondition');
  assert.equal(audits.length, 1);
});
