import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { buildDemoData, SHARED_SERIAL } = require('../../functions/demo/seedData.js');
const { PERSONAS } = require('../../functions/demo/personas.js');
const { assertDemoProject, withinReset, writtenDuringReset, DELETE_GRACE_MS } = require('../../functions/demo/resetWindow.js');

const NOW = Date.UTC(2026, 11, 1, 18, 0, 0);
const data = buildDemoData(NOW);
const DAY = 24 * 60 * 60 * 1000;

const allStrings = (value) => {
  if (typeof value === 'string') return [value];
  if (value instanceof Date || value == null || typeof value !== 'object') return [];
  return Object.values(value).flatMap(allStrings);
};
const everyString = allStrings(data);

describe('demo seed data hygiene', () => {
  it('uses only reserved .example email domains', () => {
    const emails = everyString.flatMap((text) => text.match(/[\w.+-]+@[\w.-]+/g) || []);
    expect(emails.length).toBeGreaterThan(0);
    for (const email of emails) expect(email).toMatch(/\.example$/);
  });

  it('uses only fictional 555-01xx phone numbers', () => {
    const phones = everyString.flatMap((text) => text.match(/\(?\d{3}\)?[ -]?\d{3}-\d{4}/g) || []);
    expect(phones.length).toBeGreaterThan(0);
    for (const phone of phones) expect(phone).toMatch(/555-01\d\d$/);
  });

  it('marks every client company and person as a demo', () => {
    const clients = new Set(data.jobs.map((job) => job.data.client));
    for (const client of clients) expect(client).toMatch(/\(Demo\)$/);
    for (const tech of data.technicians) expect(tech.data.name).toMatch(/\(Demo\)$/);
  });

  it('has only all-zero bank details', () => {
    const { routing_number: routing, account_number: account, swift_code: swift } = data.invoiceBilling;
    expect(routing).toMatch(/^0+$/);
    expect(account).toMatch(/^0+$/);
    expect(swift).toMatch(/^DEMO/);
  });
});

describe('demo seed data shape', () => {
  it('covers every job status', () => {
    const statuses = new Set(data.jobs.map((job) => job.data.status));
    for (const status of ['Pending', 'Assigned', 'Dispatched', 'En Route', 'On Site', 'Ready for Signoff', 'Completed']) {
      expect(statuses).toContain(status);
    }
  });

  it('keeps billing out of job documents, as the security rules require', () => {
    for (const job of data.jobs) {
      expect(job.data.billingMigrated).toBe(true);
      expect(Object.keys(job.data)).not.toEqual(expect.arrayContaining(['serviceFee']));
      expect(job.data).not.toHaveProperty('serviceFeeDescription');
      expect(job.data).not.toHaveProperty('consumables');
    }
  });

  it('leaves pending jobs unassigned so dispatch and auto-assign can be demonstrated', () => {
    for (const job of data.jobs.filter((j) => j.data.status === 'Pending')) {
      expect(job.data.assignedTechEmail).toBe('');
    }
  });

  it('dates everything relative to now', () => {
    const later = buildDemoData(NOW + 7 * DAY);
    data.jobs.forEach((job, index) => {
      expect(later.jobs[index].data.scheduledFor.getTime() - job.data.scheduledFor.getTime()).toBe(7 * DAY);
    });
    expect(data.jobs.some((job) => Math.abs(job.data.scheduledFor.getTime() - NOW) < 4 * 60 * 60 * 1000)).toBe(true);
  });

  it('includes an unpaid invoice for the client persona, an overdue partly paid one, and paid ones', () => {
    const balance = (job) => {
      const prices = job.billing?.consumablePrices || {};
      const total = (job.billing?.serviceFee || 0) + job.consumables.reduce((sum, item) => sum + item.data.qty * (prices[item.id] || 0), 0);
      return total - job.payments.reduce((sum, p) => sum + p.data.amount, 0);
    };
    const invoiced = data.jobs.filter((job) => job.data.invoiceSent);
    expect(invoiced.some((job) => job.data.clientEmail === PERSONAS.client.email && balance(job) > 0 && job.payments.length === 0)).toBe(true);
    expect(invoiced.some((job) => job.payments.length && balance(job) > 0 && NOW - job.data.adminSignedOffAt.getTime() > 30 * DAY)).toBe(true);
    expect(invoiced.filter((job) => balance(job) === 0).length).toBeGreaterThanOrEqual(2);
  });

  it('gives a serial number two visits for asset history', () => {
    expect(data.jobs.filter((job) => job.data.serialNumber === SHARED_SERIAL)).toHaveLength(2);
  });

  it('marks technicians busy exactly when en route or on site', () => {
    const busy = data.technicians.filter((t) => t.data.status === 'busy').map((t) => t.data.email).sort();
    const active = [...new Set(data.jobs.filter((j) => ['En Route', 'On Site'].includes(j.data.status)).map((j) => j.data.assignedTechEmail))].sort();
    expect(busy).toEqual(active);
  });

  it('includes low-stock parts and one profile per persona', () => {
    expect(data.parts.some((part) => part.data.onHand < part.data.reorderPoint)).toBe(true);
    expect(data.users.map((user) => user.data.role).sort()).toEqual(['admin', 'adminAssistant', 'client', 'client', 'seniorConsultant', 'tech']);
  });

  it('gives each client persona its own jobs and an open invoice', () => {
    for (const persona of [PERSONAS.client, PERSONAS.clientSample]) {
      const own = data.jobs.filter((job) => job.data.clientEmail === persona.email);
      expect(own.length).toBeGreaterThanOrEqual(3);
      expect(own.some((job) => job.data.invoiceSent)).toBe(true);
      expect(new Set(own.map((job) => job.data.client)).size).toBe(1);
    }
  });
});

describe('demo reset guards', () => {
  it('refuses any project other than the demo project', () => {
    expect(() => assertDemoProject('sv-smart-aide-demo')).not.toThrow();
    for (const id of ['smart-hands-live', 'demo-smart-hands-ops', '', undefined]) {
      expect(() => assertDemoProject(id)).toThrow(/refused/);
    }
  });

  it('flags events inside a running or finished reset window only', () => {
    const lock = { startedAt: new Date(1000), finishedAt: new Date(2000), inProgress: false };
    expect(withinReset(lock, 1500)).toBe(true);
    expect(withinReset(lock, 999)).toBe(false);
    expect(withinReset(lock, 2001)).toBe(false);
    expect(withinReset({ startedAt: { toMillis: () => 1000 }, inProgress: true }, 99999)).toBe(true);
    expect(withinReset(undefined, 1500)).toBe(false);
    expect(withinReset(lock, Number.NaN)).toBe(false);
  });

  it('uses the document commit time for writes and the event time plus grace for deletes', () => {
    const lock = { startedAt: new Date(1000), finishedAt: new Date(2000), inProgress: false };
    const snap = (ms) => ({ exists: true, updateTime: { toMillis: () => ms } });
    const gone = { exists: false };
    // onDocumentCreated: event.data is the snapshot; delivery time (event.time) is ignored.
    expect(writtenDuringReset(lock, { data: snap(1500), time: new Date(9999).toISOString() })).toBe(true);
    expect(writtenDuringReset(lock, { data: snap(2500), time: new Date(1500).toISOString() })).toBe(false);
    // onDocumentWritten: event.data is a Change.
    expect(writtenDuringReset(lock, { data: { before: gone, after: snap(1200) } })).toBe(true);
    // Deletes fall back to the event time, with a grace window after the reset.
    expect(writtenDuringReset(lock, { data: { before: snap(500), after: gone }, time: new Date(2000 + DELETE_GRACE_MS).toISOString() })).toBe(true);
    expect(writtenDuringReset(lock, { data: { before: snap(500), after: gone }, time: new Date(2001 + DELETE_GRACE_MS).toISOString() })).toBe(false);
  });
});
