const test = require('node:test');
const assert = require('node:assert/strict');
const { DAY, conversionMetrics, dueStage, makeDraft, nextReview, intakeExclusionDecision } = require('./leadPipeline');
const now = Date.UTC(2026, 11, 22, 18);
const intake = (id, extras = {}) => ({ id, status: 'Pending review', createdAt: now - 2*DAY, ...extras });
const quote = (id, extras = {}) => ({ id, status: 'Sent', sentAt: now - 4*DAY, validUntil: now + 5*DAY, ...extras });

test('cohorts exclude explicit synthetic records and only verified linked test jobs', () => {
  const intakes = [
    intake('a'), intake('b', { status: 'Approved', jobId: 'b' }),
    intake('c', { status: 'Approved', jobId: 'c' }), intake('d', { status: 'Approved', jobId: 'd' }),
    intake('e', { isTestData: true }), intake('f', { status: 'Approved', jobId: 'f' }),
    intake('g', { status: 'Approved', jobId: 'g' }), intake('h', { status: 'Declined' }),
    intake('old', { createdAt: now - 31*DAY }), intake('future', { createdAt: now + DAY }),
  ];
  const quotes = [
    quote('one'), quote('two', { status: 'Accepted', jobId: 'j2' }),
    quote('three', { status: 'Accepted', jobId: 'j3' }), quote('four', { status: 'Withdrawn', isTestData: true }),
    quote('five', { status: 'Withdrawn' }), quote('six', { validUntil: now - 1 }),
    quote('draft', { status: 'Draft', sentAt: null }),
  ];
  const website = { source: 'website', websiteIntakeVersion: 3 };
  const jobs = new Map([
    ['b', { ...website, status: 'Pending', scheduledFor: null }],
    ['c', { ...website, status: 'Assigned', scheduledFor: now + DAY }],
    ['d', { ...website, status: 'Completed' }],
    ['f', { ...website, isTestData: true }],
    ['g', { source: 'unrelated', isTestData: true }],
    ['j2', { source: 'quote', quoteId: 'two' }],
    ['j3', { source: 'quote', quoteId: 'three', isTestData: true }],
  ]);
  assert.deepEqual(conversionMetrics(intakes, quotes, jobs, now, 30), {
    website: { received: 6, pending: 1, approved: 4, declined: 1, booked: 2, completed: 1, missingJob: 1, excluded: 2 },
    quote: { sent: 4, accepted: 1, open: 1, expired: 1, withdrawn: 1, missingJob: 0, excluded: 2 },
  });
});
test('due rules exclude premature, test, old, associated, resolved and expired records', () => {
  assert.equal(dueStage('intake', intake('a', {createdAt: now - DAY + 1}), null, now), null);
  assert.equal(dueStage('intake', intake('a', {createdAt: now - DAY}), null, now), 1);
  assert.equal(dueStage('quote', quote('q', {sentAt: now - 3*DAY + 1}), null, now), null);
  assert.equal(dueStage('quote', quote('q', {sentAt: now - 3*DAY}), null, now), 1);
  for (const row of [quote('q', {isTestData: true}), quote('q', {status: 'Accepted'}), quote('q', {status: 'Withdrawn'}), quote('q', {jobId: 'job'}), quote('q', {validUntil: now}), quote('q', {validUntil: null}), quote('q', {sentAt: now - 31*DAY})]) {
    assert.equal(dueStage('quote', row, null, now), null);
  }
  for (const status of ['Approved', 'Declined']) assert.equal(dueStage('intake', intake('a', {status}), null, now), null);
  assert.equal(dueStage('intake', intake('a'), {suppressed: true}, now), null);
});
test('draft must be approved for exact recipient; manual send starts second-stage clock', () => {
  const row = quote('q', {sentAt: now - 10*DAY, validUntil: now + 20*DAY});
  const email = 'commercial@example.com';
  let draft = makeDraft('quote', row, null, email, now);
  assert.equal(draft.approved, false);
  assert.equal(nextReview(draft, null, 'sent', now, 'admin'), null);
  const state = nextReview(draft, null, 'approve', now, 'admin');
  assert.equal(state.revision, 1);
  assert.equal(state.sentCount, undefined);
  assert.equal(makeDraft('quote', row, state, 'changed@example.com', now).approved, false);
  assert.equal(makeDraft('quote', row, state, '', now).approved, false);
  draft = makeDraft('quote', row, state, email, now);
  assert.equal(draft.approved, true);
  assert.equal(nextReview(draft, state, 'approve', now, 'admin'), null);
  const sent = nextReview(draft, state, 'sent', now, 'admin');
  assert.equal(sent.sentCount, 1);
  assert.equal(sent.revision, 2);
  assert.equal(dueStage('quote', row, sent, now + 7*DAY - 1), null);
  assert.equal(dueStage('quote', row, sent, now + 7*DAY), 2);
  assert.equal(dueStage('quote', row, {...sent, sentCount: 2}, now + 14*DAY), null);
});
test('held contact cannot be approved, and suppression never counts a send', () => {
  const draft = makeDraft('intake', intake('a'), null, '', now);
  assert.equal(nextReview(draft, null, 'approve', now, 'admin'), null);
  const stopped = nextReview(draft, null, 'suppress', now, 'admin');
  assert.equal(stopped.suppressed, true);
  assert.equal(stopped.sentCount, undefined);
});


test('missing exact intake job requires separate confirmation; mismatched links remain blocked', () => {
  const key = 'test-record';
  const approved = { status: 'Approved', jobId: key };
  const base = { type: 'intake', id: key, intake: approved, jobExists: false };
  assert.equal(intakeExclusionDecision(base), 'confirmOrphan');
  assert.equal(intakeExclusionDecision({...base, confirmedOrphan: true}), 'excludeOrphan');
  assert.equal(intakeExclusionDecision({...base, intake: {...approved, jobId: 'different'}}), 'block');
  assert.equal(intakeExclusionDecision({...base, intake: {...approved, jobId: 'different'}, confirmedOrphan: true}), 'block');
  assert.equal(intakeExclusionDecision({...base, jobExists: true, job: { source: 'quote' }}), 'block');
  assert.equal(intakeExclusionDecision({...base, jobExists: true, job: { source: 'website', websiteIntakeVersion: 2 }, confirmedOrphan: true}), 'block');
  const linked = {...base, jobExists: true, job: {source: 'website', websiteIntakeVersion: 3}};
  assert.equal(intakeExclusionDecision(linked), 'normal');
  assert.equal(intakeExclusionDecision({...linked, confirmedOrphan: true}), 'block');
  assert.equal(intakeExclusionDecision({...base, type: 'job', confirmedOrphan: true}), 'block');
  assert.equal(intakeExclusionDecision({...base, intake: {status: 'Declined', jobId: key}, confirmedOrphan: true}), 'block');
});

test('classified orphan preserves status and reference but no longer counts as a conversion or due follow-up', () => {
  const orphan = intake('orphan', {status: 'Approved', jobId: 'orphan'});
  assert.equal(conversionMetrics([orphan], [], new Map(), now, 30).website.missingJob, 1);
  const marked = {...orphan, isTestData: true, testLinkResolution: 'missingLinkedJob'};
  assert.deepEqual(conversionMetrics([marked], [], new Map(), now, 30).website, {
    received: 0, approved: 0, pending: 0, declined: 0, booked: 0, completed: 0, missingJob: 0, excluded: 1,
  });
  assert.equal(marked.status, 'Approved');
  assert.equal(marked.jobId, 'orphan');
  assert.equal(dueStage('intake', marked, null, now), null);
});
