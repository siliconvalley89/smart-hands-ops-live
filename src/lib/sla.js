import { toMillis } from './jobTime';

export const RESPONSE_TARGET_MS = 4 * 60 * 60 * 1000;

const MINUTE_MS = 60 * 1000;

export const getResponseSla = (job, nowMs) => {
  if (job.status !== 'Pending' || job.scheduledFor) return null;
  const createdMs = toMillis(job.createdAt);
  if (createdMs === null) return null;
  const timer = job.responseTimer;
  const totalPausedMs = Number.isSafeInteger(timer?.totalPausedMs) && timer.totalPausedMs >= 0 ? timer.totalPausedMs : 0;
  const paused = Number.isSafeInteger(timer?.pausedAtMs) && timer.pausedAtMs >= createdMs;
  // A paused clock uses the server-recorded pause instant, not the local time.
  // Preserve signed remaining time so a prior breach cannot be erased.
  const clockMs = paused ? timer.pausedAtMs : nowMs;
  const remainingMs = createdMs + RESPONSE_TARGET_MS + totalPausedMs - clockMs;
  return { breached: remainingMs < 0, remainingMs, ...(paused ? { paused: true } : {}) };
};

export const formatSlaLabel = ({ breached, remainingMs, paused }) => {
  const totalMinutes = Math.max(0, Math.round(Math.abs(remainingMs) / MINUTE_MS));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const span = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
  if (paused) return breached ? `Response timer paused · ${span} overdue` : `Response timer paused · ${span} remaining`;
  return breached ? `Response overdue by ${span}` : `Respond within ${span}`;
};
