// Pure helpers for the demo reset (no Firebase imports, so they unit-test without dependencies).
const { DEMO_PROJECT } = require('../environment');

const RESET_DOC = 'systemMetadata/demoReset';

function assertDemoProject(projectId) {
  if (projectId !== DEMO_PROJECT) {
    throw new Error(`Demo seed/reset refused: project "${projectId || 'unknown'}" is not ${DEMO_PROJECT}.`);
  }
}

const toMillis = (value) => {
  if (value == null) return null;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  return typeof value === 'number' ? value : null;
};

// Deletes carry no commit time of their own, only the event time, so they get a little slack.
const DELETE_GRACE_MS = 2 * 60 * 1000;

/**
 * True when a Firestore write happened while a reset was running. Triggers use this to skip
 * side effects (auto-assignment, notifications, stock sync, audit entries) for the reset's
 * own deletes and seed writes. Times come from the same server clock.
 */
function withinReset(lock, eventMs, { graceMs = 0 } = {}) {
  const started = toMillis(lock?.startedAt);
  if (started == null || !Number.isFinite(eventMs) || eventMs < started) return false;
  if (lock.inProgress === true) return true;
  const finished = toMillis(lock.finishedAt);
  return finished != null && eventMs <= finished + graceMs;
}

/**
 * When a Firestore trigger's write was committed: the document's own updateTime for creates
 * and updates (exact, in production and the emulator), the event time for deletes.
 * Works for onDocumentCreated (event.data is a snapshot) and onDocumentWritten (a Change).
 */
function eventWriteTime(event) {
  const data = event?.data;
  const doc = data && typeof data === 'object' && 'after' in data ? data.after : data;
  if (doc?.exists && doc.updateTime) return { ms: toMillis(doc.updateTime), deleted: false };
  return { ms: Date.parse(event?.time), deleted: true };
}

function writtenDuringReset(lock, event) {
  const { ms, deleted } = eventWriteTime(event);
  return withinReset(lock, ms, { graceMs: deleted ? DELETE_GRACE_MS : 0 });
}

module.exports = { RESET_DOC, DELETE_GRACE_MS, assertDemoProject, toMillis, withinReset, eventWriteTime, writtenDuringReset };
