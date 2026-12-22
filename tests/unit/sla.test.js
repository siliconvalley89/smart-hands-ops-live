import { describe, expect, it } from 'vitest';
import { RESPONSE_TARGET_MS, formatSlaLabel, getResponseSla } from '../../src/lib/sla';

const created = Date.UTC(2026, 9, 26, 12);

describe('getResponseSla', () => {
  it('gives a pending immediate request four hours from creation', () => {
    const sla = getResponseSla({ status: 'Pending', createdAt: new Date(created) }, created + RESPONSE_TARGET_MS - 60_000);
    expect(sla).toEqual({ breached: false, remainingMs: 60_000 });
  });

  it('flags a request past its target', () => {
    const sla = getResponseSla({ status: 'Pending', createdAt: new Date(created) }, created + RESPONSE_TARGET_MS + 1_000);
    expect(sla.breached).toBe(true);
  });

  it('ignores scheduled requests, dispatched jobs, and jobs without a creation time', () => {
    expect(getResponseSla({ status: 'Pending', createdAt: new Date(created), scheduledFor: new Date(created + 1) }, created)).toBeNull();
    expect(getResponseSla({ status: 'En Route', createdAt: new Date(created) }, created)).toBeNull();
    expect(getResponseSla({ status: 'Pending' }, created)).toBeNull();
  });
});

describe('formatSlaLabel', () => {
  it('describes time left and time overdue', () => {
    expect(formatSlaLabel({ breached: false, remainingMs: (2 * 60 + 5) * 60_000 })).toBe('Respond within 2h 5m');
    expect(formatSlaLabel({ breached: false, remainingMs: 30 * 60_000 })).toBe('Respond within 30m');
    expect(formatSlaLabel({ breached: true, remainingMs: -90 * 60_000 })).toBe('Response overdue by 1h 30m');
  });
});

describe('paused response clock', () => {
  const hour = 60 * 60 * 1000;
  const pending = { status: 'Pending', createdAt: new Date(created) };
  it('freezes the remaining time throughout the hold and resumes from the same value', () => {
    const paused = { ...pending, responseTimer: { pausedAtMs: created + hour, totalPausedMs: 0 } };
    expect(getResponseSla(paused, created + 20 * hour)).toEqual({ breached: false, remainingMs: 3 * hour, paused: true });
    expect(formatSlaLabel(getResponseSla(paused, created + 20 * hour))).toBe('Response timer paused · 3h 0m remaining');
    const resumed = { ...pending, responseTimer: { pausedAtMs: null, totalPausedMs: 19 * hour } };
    expect(getResponseSla(resumed, created + 20 * hour)).toEqual({ breached: false, remainingMs: 3 * hour });
    expect(getResponseSla(resumed, created + 21 * hour)).toEqual({ breached: false, remainingMs: 2 * hour });
  });
  it('preserves overdue time and includes prior holds when paused again', () => {
    const paused = { ...pending, responseTimer: { pausedAtMs: created + 11 * hour, totalPausedMs: 5 * hour } };
    expect(getResponseSla(paused, created + 30 * hour)).toEqual({ breached: true, remainingMs: -2 * hour, paused: true });
    expect(formatSlaLabel(getResponseSla(paused, created + 30 * hour))).toBe('Response timer paused · 2h 0m overdue');
  });
  it('does not show a response clock when a request has been scheduled or dispatched', () => {
    const held = { ...pending, responseTimer: { pausedAtMs: created + hour, totalPausedMs: 0 } };
    expect(getResponseSla({ ...held, scheduledFor: new Date(created + hour) }, created + hour)).toBeNull();
    expect(getResponseSla({ ...held, status: 'Assigned' }, created + hour)).toBeNull();
  });
});
