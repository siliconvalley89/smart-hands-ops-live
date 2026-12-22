// Staff response timer only: never changes job status, scheduled time or createdAt.
const RESPONSE_TIMER_REASONS = ['scopePricing', 'awaitingClient', 'awaitingAccess', 'otherReview'];
function createdTime(job) {
  const value = job?.createdAt;
  const ms = value?.toMillis ? value.toMillis() : value ? new Date(value).getTime() : NaN;
  return Number.isSafeInteger(ms) ? ms : null;
}
function transitionResponseTimer(job, { action, reason, revision }, now) {
  if (!job || job.isTestData === true || job.status !== 'Pending' || job.scheduledFor || job.invoiceSent === true) return null;
  const created = createdTime(job);
  if (created === null || !Number.isSafeInteger(now) || now < created) return null;
  const state = job.responseTimer ?? { revision: 0, totalPausedMs: 0, pausedAtMs: null };
  if (!Number.isSafeInteger(revision) || revision < 0 || state.revision !== revision ||
      !Number.isSafeInteger(state.totalPausedMs) || state.totalPausedMs < 0 ||
      state.totalPausedMs > now - created) return null;
  if (action === 'pause') {
    if (state.pausedAtMs !== null || !RESPONSE_TIMER_REASONS.includes(reason)) return null;
    return { ...state, pausedAtMs: now, reason, revision: revision + 1 };
  }
  if (action === 'resume') {
    const pausedAt = state.pausedAtMs;
    if (!Number.isSafeInteger(pausedAt) || pausedAt < created ||
        pausedAt > now || state.totalPausedMs > pausedAt - created) return null;
    return { ...state, pausedAtMs: null, totalPausedMs: state.totalPausedMs + now - pausedAt,
      lastResumedAtMs: now, revision: revision + 1 };
  }
  return null;
}
module.exports = { RESPONSE_TIMER_REASONS, transitionResponseTimer };
