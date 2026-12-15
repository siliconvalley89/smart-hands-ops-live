import { formatPacificDate, pacificDayKey, pacificDayOf, pacificMinuteMs, pacificParts } from './pacificTime';

export const JOB_WINDOW_MS = 2 * 60 * 60 * 1000;

export const toMillis = (value) => {
  if (!value) return null;
  const ms = value?.toDate ? value.toDate().getTime() : new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
};

// Dispatched = tech is en route or currently on site (not yet checked out)
export const isJobDispatched = (job) =>
  job.status === 'En Route' || (job.status === 'On Site' && !job.checkOutAt);

// Assigned = has a tech but work has not started (includes future scheduled jobs; legacy 'Dispatched' status counts here)
export const isJobAssigned = (job) =>
  Boolean(job.assignedTechEmail) &&
  !isJobDispatched(job) &&
  ['Assigned', 'Dispatched', 'Pending'].includes(job.status || 'Assigned');

export const getJobStatusLabel = (job) => (isJobAssigned(job) && job.status === 'Dispatched' ? 'Assigned' : job.status);

// Returns the time window a job occupies, or null if it is unscheduled and not in progress
// Window uses the explicit end time when set, otherwise a default length
export const getJobWindow = (job, now = Date.now()) => {
  const scheduled = toMillis(job.scheduledFor);
  if (scheduled != null) {
    const end = toMillis(job.scheduledEnd);
    return { start: scheduled, end: end != null && end > scheduled ? end : scheduled + JOB_WINDOW_MS };
  }
  if (isJobDispatched(job)) return { start: now, end: now + JOB_WINDOW_MS };
  return null;
};

// e.g. "10/19/2026 1000-1800 PT" (or just date and start time when no end time was set)
export const formatSchedule = (job) => {
  const start = toMillis(job.scheduledFor);
  if (start == null) return '';
  const datePart = formatPacificDate(start);
  const end = toMillis(job.scheduledEnd);
  if (end == null) return `${datePart} ${pacificHhmm(start)} PT`;
  const nextDay = pacificDayKey(pacificDayOf(end)) !== pacificDayKey(pacificDayOf(start));
  const endDatePart = nextDay ? `${formatPacificDate(end)} ` : '';
  return `${datePart} ${pacificHhmm(start)}-${endDatePart}${pacificHhmm(end)} PT`;
};

const pacificHhmm = (ms) => {
  const { hour, minute } = pacificParts(ms);
  return `${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}`;
};

export const BOARD_START_MINUTE = 0;
export const BOARD_END_MINUTE = 24 * 60;
export const MOVABLE_STATUSES = ['Pending', 'Assigned', 'Dispatched'];
export const isJobMovable = (job) => MOVABLE_STATUSES.includes(job.status);

export const snapMinute = (minute, step = 30) => Math.round(minute / step) * step;

const wallMinute = (ms) => {
  const { hour, minute } = pacificParts(ms);
  return hour * 60 + minute;
};

// Returns the part of a window that falls on one Pacific day within the board's visible hours, as pixel-ready minutes
// Positions are wall-clock minutes so they line up with the hour lines on 23/25-hour daylight-saving days
export const getDayPlacement = (window, day) => {
  const boardStart = pacificMinuteMs(day, BOARD_START_MINUTE);
  const boardEnd = pacificMinuteMs(day, BOARD_END_MINUTE);
  const start = Math.max(window.start, boardStart);
  const end = Math.min(window.end, boardEnd);
  if (end <= start) return null;
  const startMinute = start === boardStart ? BOARD_START_MINUTE : wallMinute(start);
  const endMinute = end === boardEnd ? BOARD_END_MINUTE : wallMinute(end);
  return { top: startMinute - BOARD_START_MINUTE, height: endMinute - startMinute };
};

export const conflictMessage = (techName, conflict) => {
  const when = conflict.scheduledFor ? formatSchedule(conflict) : 'now';
  return `${techName} is already booked on ${conflict.client || conflict.task || 'another job'} (${when}) during this window. Choose a different time or technician.`;
};

export const findTechConflict = (targetJob, techEmail, allJobs) => {
  if (!techEmail) return null;
  const now = Date.now();
  const target = getJobWindow(targetJob, now) || { start: now, end: now + JOB_WINDOW_MS };
  return allJobs.find((other) => {
    if (other.id && other.id === targetJob.id) return false;
    if (other.assignedTechEmail !== techEmail || other.status === 'Completed') return false;
    const win = getJobWindow(other, now);
    return win && win.start < target.end && target.start < win.end;
  }) || null;
};

