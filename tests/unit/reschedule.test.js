import { describe, expect, it } from 'vitest';
import { approvedScheduleFields, jobWindowMs, pacificInputParts, rescheduleProblem, shiftByWeeks, startFromInputs, weeksBetween } from '../../src/lib/reschedule';
import { pacificToMs } from '../../src/lib/pacificTime';

const HOUR = 60 * 60 * 1000;

describe('jobWindowMs', () => {
  it('keeps the window length the job already has', () => {
    const job = { scheduledFor: new Date(2026, 9, 26, 9), scheduledEnd: new Date(2026, 9, 26, 12) };
    expect(jobWindowMs(job)).toBe(3 * HOUR);
  });

  it('falls back to two hours when the job has no usable window', () => {
    expect(jobWindowMs({})).toBe(2 * HOUR);
    expect(jobWindowMs({ scheduledFor: new Date(2026, 9, 26, 12), scheduledEnd: new Date(2026, 9, 26, 9) })).toBe(2 * HOUR);
  });
});

describe('approvedScheduleFields', () => {
  it('moves the start and keeps the same length', () => {
    const job = { scheduledFor: new Date(2026, 9, 26, 9), scheduledEnd: new Date(2026, 9, 26, 10, 30) };
    const start = new Date(2026, 9, 28, 14).getTime();
    const fields = approvedScheduleFields(job, start);
    expect(fields.scheduledFor.getTime()).toBe(start);
    expect(fields.scheduledEnd.getTime() - fields.scheduledFor.getTime()).toBe(90 * 60 * 1000);
  });
});

describe('typed and week-shifted reschedules', () => {
  const pt = (y, m, d, h = 0, min = 0) => pacificToMs({ year: y, month: m, day: d, hour: h, minute: min });

  it('reads and writes Pacific date and time inputs', () => {
    const start = pt(2026, 12, 21, 9, 30);
    expect(pacificInputParts(start)).toEqual({ date: '2026-12-21', time: '09:30' });
    expect(startFromInputs('2026-12-28', '09:30')).toBe(pt(2026, 12, 28, 9, 30));
  });

  it('rejects missing or impossible dates and times', () => {
    expect(startFromInputs('', '09:30')).toBeNull();
    expect(startFromInputs('2026-12-28', '')).toBeNull();
    expect(startFromInputs('2026-02-30', '09:00')).toBeNull();
  });

  it('moves a job whole weeks at the same Pacific clock time, across daylight saving', () => {
    expect(shiftByWeeks(pt(2026, 12, 21, 9, 30), 1)).toBe(pt(2026, 12, 28, 9, 30));
    expect(shiftByWeeks(pt(2027, 3, 8, 8), -1)).toBe(pt(2027, 3, 1, 8));
    expect(shiftByWeeks(pt(2027, 3, 8, 8), 1)).toBe(pt(2027, 3, 15, 8));
  });

  it('counts whole weeks between the weeks two days fall in', () => {
    expect(weeksBetween({ year: 2026, month: 12, day: 21 }, { year: 2026, month: 12, day: 27 })).toBe(0);
    expect(weeksBetween({ year: 2026, month: 12, day: 21 }, { year: 2026, month: 12, day: 28 })).toBe(1);
    expect(weeksBetween({ year: 2026, month: 12, day: 27 }, { year: 2027, month: 1, day: 4 })).toBe(2);
    expect(weeksBetween({ year: 2027, month: 1, day: 4 }, { year: 2026, month: 12, day: 21 })).toBe(-2);
  });

  it('refuses times that have already passed, such as a mistyped year', () => {
    const now = pt(2026, 12, 17, 12);
    expect(rescheduleProblem(pt(2026, 12, 28, 9), now)).toBe('');
    expect(rescheduleProblem(pt(2020, 12, 28, 9), now)).toMatch(/already passed/);
    expect(rescheduleProblem(null, now)).toMatch(/valid date/);
  });
});
