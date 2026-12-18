import { toMillis } from './jobTime';
import { addPacificDays, pacificDayOf, pacificInputToMillis, pacificMinuteMs, pacificParts, pacificWeekDays } from './pacificTime';

const DEFAULT_WINDOW_MS = 2 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const pad = (value) => String(value).padStart(2, '0');

export const jobWindowMs = (job) => {
  const start = toMillis(job.scheduledFor);
  const end = toMillis(job.scheduledEnd);
  return start != null && end != null && end > start ? end - start : DEFAULT_WINDOW_MS;
};

export const approvedScheduleFields = (job, startMs) => ({
  scheduledFor: new Date(startMs),
  scheduledEnd: new Date(startMs + jobWindowMs(job)),
});

// Pacific date ("YYYY-MM-DD") and time ("HH:MM") for date and time inputs
export const pacificInputParts = (ms) => {
  const p = pacificParts(ms);
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` };
};

// Start time from typed Pacific date and time inputs, or null when either is missing or not a real time
export const startFromInputs = (date, time) => pacificInputToMillis(`${date || ''}T${time || ''}`);

// Same Pacific day of the week and clock time, whole weeks later (or earlier when negative)
export const shiftByWeeks = (startMs, weeks) => {
  const { hour, minute } = pacificParts(startMs);
  return pacificMinuteMs(addPacificDays(pacificDayOf(startMs), weeks * 7), hour * 60 + minute);
};

// Whole weeks (Monday to Sunday) from the week containing one Pacific day to the week containing another
export const weeksBetween = (fromDay, toDay) => {
  const monday = (day) => {
    const start = pacificWeekDays(day)[0];
    return Date.UTC(start.year, start.month - 1, start.day);
  };
  return Math.round((monday(toDay) - monday(fromDay)) / (7 * DAY_MS));
};

// Why a new start time can't be used, or '' when it can
export const rescheduleProblem = (startMs, now = Date.now()) => {
  if (startMs == null) return 'Enter a valid date and time.';
  if (startMs < now) return 'That time has already passed. Check the date, including the year.';
  return '';
};
