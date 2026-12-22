const { Timestamp } = require('firebase-admin/firestore');
const { validEmail, readContactContext } = require('./companyContacts');
const { DAY, LIMIT, SOURCE, DATE_FIELD, conversionMetrics, dueStage, makeDraft, nextReview } = require('./leadPipeline');

const STATE_COLLECTION = 'leadFollowups';
const SCAN_DOC = 'leadPipelineDaily/latest';
function stateRef(db, kind, id) { return db.collection(STATE_COLLECTION).doc(kind + '_' + id); }
async function batchRead(db, refs) {
  const result = [];
  for (let i = 0; i < refs.length; i += 100) result.push(...await db.getAll(...refs.slice(i, i + 100)));
  return result;
}
// Never read a bill-to address or invoice delivery override here. An existing
// company must have a verified commercial contact; an ambiguous account is held.
async function recipientFor(db, kind, row, tx) {
  if (kind === 'intake') return validEmail(row.email);
  const context = await readContactContext(db, row, tx);
  if (context.blocked || (context.companyId && !context.profile)) return '';
  return context.profile?.commercialEmail || context.email || '';
}
async function loadPipeline(db, days, now = Date.now()) {
  const from = Timestamp.fromMillis(now - days * DAY);
  const until = Timestamp.fromMillis(now);
  const [intakeSnap, quoteSnap, lastScan] = await Promise.all([
    ...['intake', 'quote'].map(kind => db.collection(SOURCE[kind]).where(DATE_FIELD[kind], '>=', from)
      .where(DATE_FIELD[kind], '<=', until).orderBy(DATE_FIELD[kind], 'desc').limit(LIMIT + 1).get()),
    db.doc(SCAN_DOC).get(),
  ]);
  const lastScanAt = lastScan.get('scannedAt') || null;
  if (intakeSnap.size > LIMIT || quoteSnap.size > LIMIT) {
    return { truncated: true, metrics: null, drafts: [], lastScanAt };
  }
  const rows = snap => snap.docs.map(doc => ({ ...doc.data(), id: doc.id }));
  const intakes = rows(intakeSnap);
  const quotes = rows(quoteSnap);
  const ids = [...new Set([...intakes, ...quotes].map(row => row.jobId).filter(id => typeof id === 'string' && id && !id.includes('/')))];
  const jobs = new Map((await batchRead(db, ids.map(id => db.collection('jobs').doc(id)))).filter(doc => doc.exists).map(doc => [doc.id, doc.data()]));
  const metrics = conversionMetrics(intakes, quotes, jobs, now, days);
  const candidates = [...intakes.map(row => ({ kind: 'intake', row })), ...quotes.map(row => ({ kind: 'quote', row }))]
    .filter(({ kind, row }) => dueStage(kind, row, null, now));
  const states = await batchRead(db, candidates.map(({ kind, row }) => stateRef(db, kind, row.id)));
  const drafts = [];
  // Bound contact lookups in parallel batches rather than fan-out all at once.
  for (let i = 0; i < candidates.length; i += 20) {
    const group = await Promise.all(candidates.slice(i, i + 20).map(async ({ kind, row }, offset) => {
      const state = states[i + offset].data();
      if (!dueStage(kind, row, state, now)) return null;
      return makeDraft(kind, row, state, await recipientFor(db, kind, row), now);
    }));
    drafts.push(...group.filter(Boolean));
  }
  drafts.sort((a, b) => a.createdAt - b.createdAt);
  return { truncated: false, metrics, drafts, lastScanAt };
}
async function scanPipeline(db) {
  const now = Date.now();
  const result = await loadPipeline(db, 30, now);
  // Record only a private operational snapshot. Never trigger email or SMS.
  await db.doc(SCAN_DOC).set({
    scannedAt: now, truncated: result.truncated,
    dueCount: result.truncated ? null : result.drafts.length,
    heldCount: result.truncated ? null : result.drafts.filter(d => !d.recipient).length,
  });
}
async function reviewFollowup(db, { kind, id, action, revision, recipient, actor }) {
  return db.runTransaction(async tx => {
    const ref = stateRef(db, kind, id);
    const [source, stateDoc] = await Promise.all([tx.get(db.collection(SOURCE[kind]).doc(id)), tx.get(ref)]);
    const state = stateDoc.data();
    if (!source.exists || (state?.revision ?? 0) !== revision) return false;
    const row = { ...source.data(), id };
    const now = Date.now();
    if (!dueStage(kind, row, state, now)) return false;
    const currentRecipient = await recipientFor(db, kind, row, tx);
    const draft = makeDraft(kind, row, state, currentRecipient, now);
    if (action !== 'suppress' && recipient !== currentRecipient) return false;
    const next = nextReview(draft, state, action, now, actor);
    if (!next) return false;
    tx.set(ref, next);
    tx.create(db.collection('auditLog').doc(), {
      entityType: 'leadFollowup', action: 'leadFollowup' + action[0].toUpperCase() + action.slice(1),
      actorEmail: actor, createdAt: Timestamp.fromMillis(now), details: { kind, recordId: id, stage: draft.stage },
    });
    return true;
  });
}
module.exports = { loadPipeline, scanPipeline, reviewFollowup };
