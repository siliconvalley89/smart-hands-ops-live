// Pure cohort and follow-up rules. Never infer a relationship from a contact name,
// email address, or timing. Only explicit test flags and verified job links count.
const DAY = 86400000;
const MAX_AGE = 30 * DAY;
const LIMIT = 500;
const SOURCE = Object.freeze({ intake: 'websiteIntakes', quote: 'quotes' });
const DATE_FIELD = Object.freeze({ intake: 'createdAt', quote: 'sentAt' });
const messages = Object.freeze({
  intake: {
    subject: 'Following up on your SVSH service request',
    body: 'Hello,\n\nThank you for contacting Silicon Valley Smart Hands. Are you still looking for assistance with your recent service request? Please reply if you would like to discuss the next steps. If you no longer need assistance, please let us know.\n\nBest regards,\nSilicon Valley Smart Hands LLC',
  },
  quote: {
    subject: 'Following up on your SVSH quote',
    body: 'Hello,\n\nWe are following up on the quote we recently provided. Please let us know if you have any questions or would like to discuss the next steps. If the service is no longer needed, please let us know.\n\nBest regards,\nSilicon Valley Smart Hands LLC',
  },
});
function millis(value) {
  const n = typeof value?.toMillis === 'function' ? value.toMillis() : value instanceof Date ? value.getTime() : typeof value === 'number' ? value : NaN;
  return Number.isFinite(n) ? n : null;
}
function linkedJob(kind, record, jobs) {
  if (!record.jobId || (kind === 'intake' && record.jobId !== record.id)) return null;
  const job = jobs.get(record.jobId);
  if (!job) return null;
  return kind === 'intake'
    ? (job.source === 'website' && job.websiteIntakeVersion === 3 ? job : null)
    : (job.source === 'quote' && job.quoteId === record.id ? job : null);
}
// Classify only an exact, same-ID website intake/job relation. A missing
// document is distinct from a present but unrelated job. Never guess links.
function intakeExclusionLink(id, intake, job, jobExists) {
  if (!intake || intake.jobId !== id) return 'inconsistent';
  if (jobExists) return job?.source === 'website' && job.websiteIntakeVersion === 3 ? 'linked' : 'inconsistent';
  return intake.status === 'Approved' ? 'missing' : 'inconsistent';
}
function intakeExclusionDecision({ type, id, intake, job, jobExists, confirmedOrphan }) {
  const link = intakeExclusionLink(id, intake, job, jobExists);
  if (confirmedOrphan === true) {
    // Never reclassify a now-existing or mismatched job under an orphan approval.
    return type === 'intake' && link === 'missing' ? 'excludeOrphan' : 'block';
  }
  if (type === 'intake' && intake?.status === 'Approved' && link !== 'linked') {
    return link === 'missing' ? 'confirmOrphan' : 'block';
  }
  return 'normal';
}
function isExcluded(kind, record, jobs) {
  return record.isTestData === true || linkedJob(kind, record, jobs)?.isTestData === true;
}
function within(value, cutoff, now) {
  const time = millis(value);
  return time !== null && time >= cutoff && time <= now;
}
function conversionMetrics(intakes, quotes, jobs, now, days) {
  const cutoff = now - days * DAY;
  const website = { received: 0, approved: 0, pending: 0, declined: 0, booked: 0, completed: 0, missingJob: 0, excluded: 0 };
  const quote = { sent: 0, accepted: 0, open: 0, expired: 0, withdrawn: 0, missingJob: 0, excluded: 0 };
  for (const row of intakes) {
    if (!within(row.createdAt, cutoff, now)) continue;
    if (isExcluded('intake', row, jobs)) { website.excluded++; continue; }
    if (!['Pending review', 'Approved', 'Declined'].includes(row.status)) continue;
    website.received++;
    if (row.status === 'Pending review') website.pending++;
    if (row.status === 'Declined') website.declined++;
    if (row.status !== 'Approved') continue;
    website.approved++;
    const job = linkedJob('intake', row, jobs);
    if (!job) { website.missingJob++; continue; }
    if (job.status === 'Completed') website.completed++;
    // A requested website time is NOT a confirmed schedule.
    if (job.status === 'Completed' || (millis(job.scheduledFor) !== null) || (millis(job.checkInAt) !== null)) website.booked++;
  }
  for (const row of quotes) {
    if (!within(row.sentAt, cutoff, now)) continue;
    if (isExcluded('quote', row, jobs)) { quote.excluded++; continue; }
    if (!['Sent', 'Accepted', 'Withdrawn'].includes(row.status)) continue;
    quote.sent++;
    if (row.status === 'Accepted') {
      quote.accepted++;
      if (!linkedJob('quote', row, jobs)) quote.missingJob++;
    } else if (row.status === 'Withdrawn') quote.withdrawn++;
    else if (millis(row.validUntil) > now) quote.open++;
    else if (millis(row.validUntil) !== null) quote.expired++;
  }
  return { website, quote };
}
// A review is allowed only when the actual lead is still open. At most two
// follow-ups; a second becomes due seven days after an explicitly logged send.
function dueStage(kind, row, state, now) {
  if (!SOURCE[kind] || !row || row.isTestData === true || row.jobId || state?.suppressed === true) return null;
  const created = millis(row[DATE_FIELD[kind]]);
  if (created === null || now - created > MAX_AGE || created > now) return null;
  if (kind === 'intake' && row.status !== 'Pending review') return null;
  if (kind === 'quote' && (row.status !== 'Sent' || !(millis(row.validUntil) > now))) return null;
  const count = state?.sentCount ?? 0;
  if (count === 0) return now - created >= (kind === 'intake' ? DAY : 3 * DAY) ? 1 : null;
  const last = millis(state.lastSentAt);
  if (count === 1 && last !== null && now - last >= 7 * DAY) return 2;
  return null;
}
function makeDraft(kind, row, state, recipient, now) {
  const stage = dueStage(kind, row, state, now);
  if (!stage) return null;
  const message = messages[kind];
  return {
    kind, id: row.id, stage, recipient: recipient || '',
    subject: message.subject, body: message.body,
    createdAt: millis(row[DATE_FIELD[kind]]),
    label: String(kind === 'intake' ? row.companyName || row.fullName || 'Website request' : row.clientCompany || row.client || 'Quote').slice(0, 160),
    revision: state?.revision ?? 0,
    approved: Boolean(recipient && state?.approval?.stage === stage &&
      state.approval.recipient === recipient && state.approval.subject === message.subject && state.approval.body === message.body),
  };
}
function nextReview(draft, state, action, now, actor) {
  const previous = state || {};
  const revision = (previous.revision ?? 0) + 1;
  if (!draft) return null;
  if (action === 'suppress') return { ...previous, revision, suppressed: true, approval: null, reviewedBy: actor, reviewedAt: now };
  if (!draft.recipient) return null;
  if (action === 'approve') {
    if (draft.approved) return null;
    return { ...previous, revision, approval: { stage: draft.stage, recipient: draft.recipient, subject: draft.subject, body: draft.body }, reviewedBy: actor, reviewedAt: now };
  }
  if (action === 'sent' && draft.approved) {
    return { ...previous, revision, approval: null, sentCount: draft.stage, lastSentAt: now, reviewedBy: actor, reviewedAt: now };
  }
  return null;
}
module.exports = { DAY, MAX_AGE, LIMIT, SOURCE, DATE_FIELD, millis, linkedJob, intakeExclusionDecision, isExcluded, conversionMetrics, dueStage, makeDraft, nextReview };
